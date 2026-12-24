import { Prisma, type Currency, type Payment } from '@prisma/client';
import { formatMoney } from '../../../../../shared/money-format';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { moneyToApiString } from '../../financial/domain/money';
import { advanceFromPayment, advanceHeld, advanceInclude, refundCustomerAdvance, uuidFrom } from '../customer-advances';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from '../treasury-policy';
import { releaseDeposits } from './deposit-links';

export const DEPOSIT_CANCEL_REASON = 'Deposit cancelled by admin';
const usedError = () => new AppError('This deposit is already used on a delivered invoice. Post a sales return instead. / استُعمل هذا العربون على فاتورة مسلّمة. سجّل مرتجع مبيعات.', 409, 'DEPOSIT_USED');
const alreadyRefunded = () => new AppError('This deposit was already refunded or reversed / سبق رد هذا العربون أو إلغاؤه', 409, 'DEPOSIT_REFUNDED');

type Refunded = Partial<Record<Currency, string>>;

/** The person hands over the amount their screen showed. If the deposit changed since, nothing is paid. */
function assertRefundShown(shown: Refunded | undefined, now: Refunded) {
  if (!shown || (['USD', 'LBP'] as const).every(currency => new Prisma.Decimal(shown[currency] ?? 0).eq(now[currency] ?? 0))) return;
  const amounts = (['USD', 'LBP'] as const).flatMap(currency => now[currency] ? [formatMoney(now[currency], currency)] : []).join(' + ');
  throw new AppError(`This deposit changed. ${amounts} can be refunded now. Nothing was paid. / تغيّر هذا العربون. المبلغ القابل للرد الآن ${amounts}. لم يُدفع شيء.`, 409, 'DEPOSIT_CHANGED');
}

/** Admin only: takes the deposit off its undelivered invoice and pays back everything still refundable, in one save. `refund` is the amount the person was shown. */
export async function cancelDeposit(tx: TreasuryTx, input: { advanceId: string; branchId: string; userId: string; boxId: string; requestId: string; refund?: string }):
  Promise<{ advanceId: string; refunded: string; currency: Currency }> {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'CANCEL_DEPOSIT', input.advanceId);
  const find = () => tx.customerAdvance.findFirst({ where: { id: input.advanceId, branchId: input.branchId }, include: advanceInclude });
  const before = await find();
  if (!before) throw new NotFoundError('Deposit in this branch not found');
  const previous = await tx.customerAdvanceRefund.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.advanceId !== before.id) throw new AppError('This refund request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return { advanceId: before.id, refunded: moneyToApiString(previous.amount, before.currency), currency: before.currency };
  }
  await releaseDeposits(tx, { advanceId: before.id, userId: input.userId, reason: DEPOSIT_CANCEL_REASON });
  const advance = (await find())!, held = advanceHeld(advance);
  if (held.lte(0)) {
    if (advance.refunds.length || advance.payment?.voidedAt) throw alreadyRefunded();
    throw usedError();
  }
  const refunded = moneyToApiString(held, advance.currency);
  assertRefundShown(input.refund === undefined ? undefined : { [advance.currency]: input.refund }, { [advance.currency]: refunded });
  await refundCustomerAdvance(tx, { advanceId: advance.id, customerId: advance.customerId, branchId: input.branchId, userId: input.userId, amount: refunded,
    boxId: input.boxId, businessDate: todayInBusinessTimezone(), reason: DEPOSIT_CANCEL_REASON, requestId: input.requestId });
  return { advanceId: advance.id, refunded, currency: advance.currency };
}

/** Admin only: cancels an old prepaid purchase, or finishes one cancelled without a refund, and pays back every receipt in its own currency. */
export async function cancelOldPrepaid(tx: TreasuryTx, input: { prepaidId: string; branchId: string; userId: string; boxIds: Partial<Record<Currency, string>>; requestId: string; refund?: Refunded }):
  Promise<{ prepaidId: string; refunded: Refunded }> {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'CANCEL_OLD_PREPAID', input.prepaidId);
  const prepaid = await tx.prepaidPurchase.findFirst({ where: { id: input.prepaidId, debt: { branchId: input.branchId } },
    include: { debt: { include: { paymentAllocations: { where: { voidedAt: null, payment: { voidedAt: null } }, include: { payment: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } } } });
  if (!prepaid) throw new NotFoundError('Prepaid purchase in this branch not found');
  const total = (rows: Array<{ currency: Currency; amount: Prisma.Decimal }>) => {
    const sums = new Map<Currency, Prisma.Decimal>();
    for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? new Prisma.Decimal(0)).plus(row.amount));
    return Object.fromEntries([...sums].map(([currency, amount]) => [currency, moneyToApiString(amount, currency)])) as Refunded;
  };
  const requestIdAt = (index: number) => index === 0 ? input.requestId : uuidFrom({ requestId: input.requestId, index });

  const previous = await tx.customerAdvanceRefund.findUnique({ where: { requestId: input.requestId }, include: { advance: true } });
  if (previous) {
    if (previous.advance.prepaidPurchaseId !== prepaid.id) throw new AppError('This refund request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    const count = await tx.customerAdvance.count({ where: { prepaidPurchaseId: prepaid.id } });
    const saved = await tx.customerAdvanceRefund.findMany({ where: { requestId: { in: Array.from({ length: count }, (_, index) => requestIdAt(index)) } }, include: { advance: true } });
    return { prepaidId: prepaid.id, refunded: total(saved.map(row => ({ currency: row.advance.currency, amount: row.amount }))) };
  }
  if (prepaid.status === 'DELIVERED') throw usedError();
  const { debt } = prepaid, allocations = debt.paymentAllocations;
  const cancelled = debt.status === 'CANCELLED' || Boolean(debt.cancelledAt);
  if (cancelled && !allocations.length) throw alreadyRefunded();
  if (allocations.some(row => !input.boxIds[row.payment.currency])) throw new ValidationError('Choose a cash box for each currency / اختر صندوقًا لكل عملة');

  // One payment can reach the debt through more than one row; it becomes one deposit.
  const receipts = new Map<string, { payment: Payment; amount: Prisma.Decimal }>();
  for (const row of allocations) receipts.set(row.paymentId, { payment: row.payment, amount: row.paymentAmount.plus(receipts.get(row.paymentId)?.amount ?? 0) });
  assertRefundShown(input.refund, total([...receipts.values()].map(row => ({ currency: row.payment.currency, amount: row.amount }))));
  const now = new Date();
  const voided = await tx.paymentAllocation.updateMany({ where: { id: { in: allocations.map(row => row.id) }, voidedAt: null }, data: { voidedAt: now, voidedById: input.userId } });
  if (voided.count !== allocations.length) throw treasuryConcurrent();
  for (const [index, { payment, amount }] of [...receipts.values()].entries()) {
    const advance = (await advanceFromPayment(tx, payment, amount, { prepaidPurchaseId: prepaid.id, allowImported: true }))!;
    await refundCustomerAdvance(tx, { advanceId: advance.id, customerId: advance.customerId, branchId: input.branchId, userId: input.userId, amount: moneyToApiString(amount, payment.currency),
      boxId: input.boxIds[payment.currency]!, businessDate: todayInBusinessTimezone(), reason: DEPOSIT_CANCEL_REASON, requestId: requestIdAt(index) });
  }
  if (!cancelled) await tx.debt.update({ where: { id: debt.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelledById: input.userId, cancelReason: DEPOSIT_CANCEL_REASON } });
  return { prepaidId: prepaid.id, refunded: total([...receipts.values()].map(row => ({ currency: row.payment.currency, amount: row.amount }))) };
}
