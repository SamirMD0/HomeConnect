import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { treasuryAmount, type TreasuryMoneyInput } from './treasury-money';
import { assertBoxDate, postTreasuryVoucher, reservedCash } from './treasury-posting';
import { treasuryActor, treasuryAdmin, treasuryBoxVisible, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { earlierUnclosedDay, mayEndBelowZero, needsFirstCount, openingDates, unclosedDays } from './treasury-unclosed';

/** Recorded when a count differs and nobody typed a reason: closing never asks for one. */
export const COUNT_DIFFERENCE_REASON = 'Count difference at the daily close / فرق جرد عند الإقفال اليومي';

const countFirst = () => new AppError('Count this box first. / عُدّ هذا الصندوق أولاً.', 409, 'TREASURY_COUNT_FIRST');

export interface CloseQuery { branchId: string; userId: string; boxId: string; businessDate: string }
export interface CloseCommand extends CloseQuery { countedBalance: TreasuryMoneyInput; reason?: string; expectedVersion?: number }

async function closingBox(tx: TreasuryTx, input: CloseQuery) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  const box = await tx.cashBox.findFirst({ where: { id: input.boxId, branchId: input.branchId, isActive: true } });
  if (!box || !(await treasuryBoxVisible(tx, actor, box))) throw new NotFoundError('Cash box not found');
  return { actor, box };
}

export async function closePreview(tx: TreasuryTx, input: CloseQuery) {
  const { box } = await closingBox(tx, input);
  const date = businessDateToPrisma(parseBusinessDate(input.businessDate));
  const [before, during, all, reserved] = await Promise.all([
    tx.treasuryEntry.aggregate({ where: { boxId: box.id, businessDate: { lt: date } }, _sum: { amount: true } }),
    tx.treasuryEntry.aggregate({ where: { boxId: box.id, businessDate: date }, _sum: { amount: true } }),
    tx.treasuryEntry.aggregate({ where: { boxId: box.id }, _sum: { amount: true } }),
    reservedCash(tx, box.id),
  ]);
  const openingBalance = before._sum.amount ?? new Prisma.Decimal(0);
  const dayMovement = during._sum.amount ?? new Prisma.Decimal(0);
  return { box, openingBalance, dayMovement, expectedBalance: openingBalance.plus(dayMovement),
    currentBalance: box.balance, ledgerBalance: all._sum.amount ?? new Prisma.Decimal(0), reservedAmount: reserved };
}

export async function closeDay(tx: TreasuryTx, input: CloseCommand) {
  const { actor, box } = await closingBox(tx, input);
  if (actor.role === 'ADMIN') await treasuryAdmin(tx, actor.id, 'CLOSE_CASH_BOX_DAY', box.id);
  const date = parseBusinessDate(input.businessDate);
  if (date > todayInBusinessTimezone()) throw new ValidationError('A future business date cannot be closed');
  const counted = treasuryAmount(input.countedBalance, box.currency);
  const typed = input.reason?.trim() || null;
  const previous = await tx.treasuryDailyClose.findUnique({ where: { boxId_businessDate: { boxId: box.id, businessDate: businessDateToPrisma(date) } } });
  if (previous) {
    // A repeat of the same count is the same close; a typed reason must match, an empty one never conflicts.
    if (!previous.countedBalance.eq(counted) || (typed !== null && previous.reason !== typed)) throw new AppError('This box already has a different count for that date', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== box.version) throw new AppError('Money in this box changed after your preview. Refresh and count again. / تغير رصيد الصندوق. حدّث المعاينة وأعد العد.', 409, 'TREASURY_COUNT_CHANGED');
  if (needsFirstCount(box)) throw countFirst();
  // The first count is the starting line: closing an older day would change a counted balance.
  const start = (await openingDates(tx, [box.id])).get(box.id);
  if (start && date < prismaDateToBusinessDate(start)) {
    const opened = prismaDateToBusinessDate(start);
    throw new AppError(`This box was first counted on ${opened}. Days before that are already in the count. / عُدّ هذا الصندوق أول مرة في ${opened}، والأيام السابقة داخلة في العدّ.`, 409, 'TREASURY_BEFORE_OPENING');
  }
  assertBoxDate(box, date);
  // Days close in order. Before 2.10.2 closing a later day silently hid the earlier
  // unclosed days of the box (they were never counted and could never be closed).
  const earlier = await earlierUnclosedDay(tx, box, date);
  if (earlier) throw new AppError(`Close ${earlier} first: money moved in this box that day and it is not closed yet. / أقفل يوم ${earlier} أولاً.`, 409, 'TREASURY_EARLIER_DAY_OPEN');
  const preview = await closePreview(tx, input);
  if (!preview.ledgerBalance.eq(box.balance)) throw new AppError('This box balance differs from its entries. Review treasury checks before counting.', 409, 'TREASURY_LEDGER_MISMATCH');
  // No cash can be counted for a day that ended below zero, and a count of 0 would invent the missing money.
  if (preview.expectedBalance.lt(0) && !mayEndBelowZero(box)) throw new AppError(`This box was below zero at the end of ${date}. That day closes together with the next day that has enough money. / كان الرصيد تحت الصفر في نهاية ${date}، ويُقفل مع أول يوم لاحق فيه مال كافٍ.`, 409, 'TREASURY_DAY_BELOW_ZERO');
  if (counted.lt(0) && !mayEndBelowZero(box)) throw new ValidationError('Counted cash cannot be negative');
  const difference = counted.minus(preview.expectedBalance);
  // No reason prompt: a difference without one is recorded with a fixed reason.
  const reason = typed ?? (difference.eq(0) ? null : COUNT_DIFFERENCE_REASON);
  const id = randomUUID();
  const adjustment = !difference.eq(0) ? await postTreasuryVoucher(tx, { branchId: input.branchId, userId: actor.id,
    businessDate: date, sourceType: 'BOX_DAILY_CLOSE', sourceId: id, sourceDirection: 'IN', type: 'ADJUSTMENT',
    amount: difference.abs(), currency: box.currency, exchangeRate: await ExchangeRatesService.snapshotFor(box.currency, businessDateToPrisma(date), tx),
    fromBoxId: difference.lt(0) ? box.id : null, toBoxId: difference.lt(0) ? null : box.id, reason: reason!,
    details: { expectedBalance: preview.expectedBalance.toFixed(2), countedBalance: counted.toFixed(2) } }) : null;
  const changed = await tx.cashBox.updateMany({ where: { id: box.id, version: box.version + (adjustment ? 1 : 0), closedThrough: box.closedThrough },
    data: { closedThrough: businessDateToPrisma(date), version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  const saved = await tx.treasuryDailyClose.create({ data: { id, branchId: input.branchId, boxId: box.id, currency: box.currency,
    businessDate: businessDateToPrisma(date), openingBalance: preview.openingBalance, expectedBalance: preview.expectedBalance,
    countedBalance: counted, difference, reason, closedById: actor.id, adjustmentVoucherId: adjustment?.id ?? null } });
  if (difference.lt(0)) await tx.staffShortage.create({ data: { branchId: input.branchId, userId: box.kind === 'CUSTODY' ? box.ownerUserId! : actor.id,
    currency: box.currency, amount: difference.abs(), source: 'DAILY_CLOSE', sourceId: id, reason: reason!, createdById: actor.id } });
  return saved;
}

/**
 * Admin: close every unclosed day of one box up to `through`, oldest first, each
 * with the cash counted as expected (no difference). For a box nobody closed for a
 * while, when the admin confirms the money matched on each of those days.
 */
export async function closeDaysMatched(tx: TreasuryTx, input: { branchId: string; userId: string; boxId: string; through: string }) {
  const { actor, box } = await closingBox(tx, { ...input, businessDate: input.through });
  await treasuryAdmin(tx, actor.id, 'CLOSE_CASH_BOX_DAYS', box.id);
  const through = parseBusinessDate(input.through);
  if (through > todayInBusinessTimezone()) throw new ValidationError('A future business date cannot be closed');
  if (needsFirstCount(box)) throw countFirst();
  const days = (await unclosedDays(tx, [box])).filter((day) => day.businessDate <= through);
  const closed = [];
  for (const day of days) {
    closed.push(await closeDay(tx, { branchId: input.branchId, userId: actor.id, boxId: box.id, businessDate: day.businessDate,
      countedBalance: day.expectedBalance }));
  }
  return { boxId: box.id, closed: closed.length, days: days.map((day) => day.businessDate) };
}
