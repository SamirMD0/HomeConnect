import { Prisma, type CashBox, type TreasuryVoucher } from '@prisma/client';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { treasuryAmount, type TreasuryMoneyInput } from './treasury-money';
import { activeBox, assertBoxDate, moveBox, postTreasuryVoucher, replayVoucher, treasuryFingerprint } from './treasury-posting';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { NotificationsService } from '../notifications/notifications.service';

export interface TreasuryCommand { branchId: string; userId: string; businessDate: string }
export interface OpeningCommand extends TreasuryCommand { boxId: string; countedBalance: TreasuryMoneyInput; reason?: string; expectedVersion?: number }
export interface AdjustmentCommand extends TreasuryCommand { boxId: string; amount: TreasuryMoneyInput; reason: string; requestId: string }
export interface TransferCommand extends TreasuryCommand { fromBoxId: string; toBoxId: string; amount: TreasuryMoneyInput; requestId: string; reason?: string }
export interface TransferDecision { branchId: string; userId: string; voucherId: string; decision: 'CONFIRM' | 'REJECT'; reason?: string }

async function commandBox(tx: TreasuryTx, input: TreasuryCommand & { boxId: string }) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  const box = await tx.cashBox.findFirst({ where: { id: input.boxId, branchId: input.branchId, isActive: true } });
  if (!box) throw new NotFoundError('Active cash box in this branch not found');
  return { actor, box };
}
const rateFor = (tx: TreasuryTx, box: CashBox, date: string) => ExchangeRatesService.snapshotFor(box.currency, businessDateToPrisma(date), tx);

export async function openBox(tx: TreasuryTx, input: OpeningCommand) {
  const { box } = await commandBox(tx, input);
  await treasuryAdmin(tx, input.userId, 'OPEN_CASH_BOX', box.id);
  const date = parseBusinessDate(input.businessDate);
  const counted = treasuryAmount(input.countedBalance, box.currency);
  if (counted.lt(0) && !(box.kind === 'BANK' && box.allowNegative)) throw new ValidationError('Counted cash cannot be negative');
  const rate = await rateFor(tx, box, date);
  const source = { sourceType: 'BOX_OPENING', sourceId: box.id };
  const fingerprint = treasuryFingerprint({ ...source, branchId: input.branchId, userId: input.userId, date, counted: counted.toFixed(2), rate: rate.toFixed(6), reason: input.reason?.trim() || null });
  const previous = await replayVoucher(tx, source, 'IN', fingerprint);
  if (previous) return previous;
  if (input.expectedVersion !== undefined && input.expectedVersion !== box.version) throw new AppError('Money in this box changed after your preview. Refresh and count again. / تغير رصيد الصندوق. حدّث المعاينة وأعد العد.', 409, 'TREASURY_COUNT_CHANGED');
  // Custody boxes are counted from creation. Only an old custody box left below zero (listed in the
  // treasury checks as "Custody below zero — review") may still be opened by count to correct it.
  if (box.kind === 'CUSTODY' && !(box.openedAt === null && box.balance.lt(0))) {
    throw new AppError('Personal custody boxes are counted from creation and need no opening count / صناديق العهدة الشخصية معدودة منذ إنشائها ولا تحتاج إلى عدّ افتتاحي', 409, 'TREASURY_CUSTODY_COUNTED');
  }
  if (box.openedAt) throw new AppError('This box already has an opening count', 409, 'TREASURY_ALREADY_OPENED');
  const difference = counted.minus(box.balance);
  const voucher = await postTreasuryVoucher(tx, { ...input, ...source, type: 'OPENING', sourceDirection: 'IN', businessDate: date,
    amount: difference.abs(), currency: box.currency, exchangeRate: rate, fromBoxId: difference.lt(0) ? box.id : null,
    toBoxId: difference.lt(0) ? null : box.id, fingerprint, details: { expectedBalance: box.balance.toFixed(2), countedBalance: counted.toFixed(2) } });
  const changed = await tx.cashBox.updateMany({ where: { id: box.id, openedAt: null, version: box.version + 1, balance: counted },
    data: { openedAt: new Date(), openedById: input.userId, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  return voucher;
}

export async function adjustBox(tx: TreasuryTx, input: AdjustmentCommand) {
  const { box } = await commandBox(tx, input);
  await treasuryAdmin(tx, input.userId, 'ADJUST_CASH_BOX', box.id);
  if (!input.reason.trim()) throw new ValidationError('An adjustment reason is required / اكتب سبب التسوية');
  const signed = treasuryAmount(input.amount, box.currency);
  if (signed.eq(0)) throw new ValidationError('A zero adjustment is not allowed');
  const date = parseBusinessDate(input.businessDate);
  return postTreasuryVoucher(tx, { ...input, sourceType: 'BOX_ADJUSTMENT', sourceId: input.requestId, type: 'ADJUSTMENT', sourceDirection: 'IN',
    amount: signed.abs(), currency: box.currency, exchangeRate: await rateFor(tx, box, date), businessDate: date,
    fromBoxId: signed.lt(0) ? box.id : null, toBoxId: signed.lt(0) ? null : box.id });
}

export async function transfer(tx: TreasuryTx, input: TransferCommand) {
  const { actor, box: from } = await commandBox(tx, { ...input, boxId: input.fromBoxId });
  const to = await activeBox(tx, input.toBoxId, input.branchId, from.currency);
  const handover = from.kind === 'CUSTODY';
  if (handover) {
    if (from.ownerUserId !== actor.id) throw new AuthorizationError('Only the custody owner may hand over their cash');
    if (to.kind !== 'BRANCH_CASH') throw new ValidationError('Hand over custody to a branch cash box of the same currency');
  } else {
    await treasuryAdmin(tx, actor.id, 'TRANSFER_BRANCH_MONEY', from.id);
    if (to.kind === 'CUSTODY') throw new ValidationError('Branch transfers require a branch cash or bank destination');
  }
  const date = parseBusinessDate(input.businessDate);
  const voucher = await postTreasuryVoucher(tx, { ...input, sourceType: 'BOX_TRANSFER', sourceId: input.requestId, type: 'TRANSFER', sourceDirection: 'TRANSFER',
    currency: from.currency, exchangeRate: await rateFor(tx, from, date), businessDate: date, status: handover ? 'PENDING' : 'POSTED' });
  // A handover waits for the receiving box's keeper (or an admin): tell them.
  if (handover && voucher.status === 'PENDING')
    await NotificationsService.notify(tx, await NotificationsService.boxDeciders(tx, to.id), {
      kind: 'HANDOVER_WAITING', title: `Handover waiting from ${actor.fullName}`, body: `Into ${to.name}`,
      amount: voucher.amount.toFixed(2), currency: voucher.currency, branchId: voucher.branchId,
      entityType: 'treasury_voucher', entityId: voucher.id, route: '/treasury?tab=handovers', dedupeKey: handoverWaitingKey(voucher.id),
    }, { except: actor.id });
  return voucher;
}

const handoverWaitingKey = (voucherId: string) => `handover:${voucherId}:waiting`;

/** A pending voucher receives its final date and entries only when confirmed. */
export async function decideTransfer(tx: TreasuryTx, input: TransferDecision) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  const voucher = await tx.treasuryVoucher.findFirst({ where: { id: input.voucherId, branchId: input.branchId, type: 'TRANSFER', sourceType: 'BOX_TRANSFER' } });
  if (!voucher?.fromBoxId || !voucher.toBoxId) throw new NotFoundError('Handover not found');
  const from = await tx.cashBox.findUniqueOrThrow({ where: { id: voucher.fromBoxId } });
  const to = await tx.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId } });
  if (from.kind !== 'CUSTODY' || to.kind !== 'BRANCH_CASH') throw new ValidationError('Only custody handovers need a receiver decision');
  if (actor.role !== 'ADMIN' && !(await tx.cashBoxKeeper.findUnique({ where: { boxId_userId: { boxId: to.id, userId: actor.id } } }))) {
    throw new AuthorizationError('Only an admin or a current keeper of the receiving box may decide this handover');
  }
  if (actor.role === 'ADMIN') await treasuryAdmin(tx, actor.id, 'DECIDE_CASH_HANDOVER', voucher.id);
  return finalizePendingTransfer(tx, voucher, from, to, actor.id, input.decision, input.reason);
}

/** Shared posting mechanics; caller must authorize the exact source and box pair first. */
export async function finalizePendingTransfer(tx: TreasuryTx, voucher: TreasuryVoucher, from: CashBox, to: CashBox,
  userId: string, decision: 'CONFIRM' | 'REJECT', reason?: string, postingDate?: string) {
  const reject = decision === 'REJECT';
  if (reject && !reason?.trim()) throw new ValidationError('A rejection reason is required / اكتب سبب الرفض');
  const target = reject ? 'REJECTED' : 'POSTED';
  if (voucher.status === target) {
    if (reject && voucher.rejectReason !== reason!.trim()) throw new AppError('This handover was rejected with a different reason', 409, 'IDEMPOTENCY_CONFLICT');
    return voucher;
  }
  if (voucher.status !== 'PENDING') throw new AppError('This handover has already been decided', 409, 'TREASURY_HANDOVER_DECIDED');
  const now = new Date();
  let date = postingDate ? parseBusinessDate(postingDate) : prismaDateToBusinessDate(voucher.businessDate);
  if (!reject) {
    if (!from.isActive || !to.isActive) throw new ValidationError('Reactivate both boxes before confirming a handover');
    if (!postingDate && [from, to].some(box => box.closedThrough && date <= prismaDateToBusinessDate(box.closedThrough))) date = todayInBusinessTimezone();
    assertBoxDate(from, date); assertBoxDate(to, date);
  }
  const changed = await tx.treasuryVoucher.updateMany({ where: { id: voucher.id, status: 'PENDING' }, data: reject
    ? { status: 'REJECTED', rejectedById: userId, rejectedAt: now, rejectReason: reason!.trim() }
    : { status: 'POSTED', confirmedById: userId, confirmedAt: now, businessDate: businessDateToPrisma(date) } });
  if (changed.count !== 1) throw treasuryConcurrent();
  if (reject) {
    const released = await tx.cashBox.updateMany({ where: { id: from.id, version: from.version }, data: { version: { increment: 1 } } });
    if (released.count !== 1) throw treasuryConcurrent();
  } else {
    const changes = [{ box: from, delta: voucher.amount.negated() }, { box: to, delta: voucher.amount }].sort((a, b) => a.box.id.localeCompare(b.box.id));
    for (const { box, delta } of changes) await moveBox(tx, box, delta, date, true, false, 'The sender no longer holds enough spendable cash for this handover');
    await tx.treasuryEntry.createMany({ data: changes.map(({ box, delta }) => ({ branchId: voucher.branchId, voucherId: voucher.id, boxId: box.id, currency: voucher.currency, businessDate: businessDateToPrisma(date), amount: delta })) });
  }
  if (voucher.sourceType === 'BOX_TRANSFER' && from.kind === 'CUSTODY') {
    // Decided: the keepers' "waiting" notes are done, and the sender hears the answer.
    await NotificationsService.settle(tx, handoverWaitingKey(voucher.id));
    await NotificationsService.notify(tx, [from.ownerUserId], {
      kind: reject ? 'HANDOVER_REJECTED' : 'HANDOVER_CONFIRMED',
      title: reject ? `Handover to ${to.name} rejected` : `Handover to ${to.name} confirmed`,
      body: reject ? reason!.trim() : null, amount: voucher.amount.toFixed(2), currency: voucher.currency, branchId: voucher.branchId,
      entityType: 'treasury_voucher', entityId: voucher.id, route: '/treasury?tab=handovers', dedupeKey: `handover:${voucher.id}:decided`,
    }, { except: userId });
  }
  return tx.treasuryVoucher.findUniqueOrThrow({ where: { id: voucher.id } });
}
