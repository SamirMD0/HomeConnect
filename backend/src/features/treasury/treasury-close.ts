import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import { businessDateToPrisma, parseBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { treasuryAmount, type TreasuryMoneyInput } from './treasury-money';
import { assertBoxDate, postTreasuryVoucher, reservedCash } from './treasury-posting';
import { treasuryActor, treasuryAdmin, treasuryBoxVisible, treasuryConcurrent, type TreasuryTx } from './treasury-policy';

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
  if (counted.lt(0) && !(box.kind === 'BANK' && box.allowNegative)) throw new ValidationError('Counted cash cannot be negative');
  const reason = input.reason?.trim() || null;
  const previous = await tx.treasuryDailyClose.findUnique({ where: { boxId_businessDate: { boxId: box.id, businessDate: businessDateToPrisma(date) } } });
  if (previous) {
    if (!previous.countedBalance.eq(counted) || previous.reason !== reason) throw new AppError('This box already has a different count for that date', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== box.version) throw new AppError('Money in this box changed after your preview. Refresh and count again. / تغير رصيد الصندوق. حدّث المعاينة وأعد العد.', 409, 'TREASURY_COUNT_CHANGED');
  assertBoxDate(box, date);
  const preview = await closePreview(tx, input);
  if (!preview.ledgerBalance.eq(box.balance)) throw new AppError('This box balance differs from its entries. Review treasury checks before counting.', 409, 'TREASURY_LEDGER_MISMATCH');
  const difference = counted.minus(preview.expectedBalance);
  if (!difference.eq(0) && !reason) throw new ValidationError('A count difference needs a reason / اكتب سبب فرق الجرد');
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
