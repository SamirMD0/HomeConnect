import type { Currency } from '@prisma/client';
import { AppError, NotFoundError } from '../../../lib/errors';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { moneyToApiString } from '../../financial/domain/money';
import { advanceHeld, advanceInclude, refundCustomerAdvance } from '../customer-advances';
import { treasuryActor, treasuryAdmin, type TreasuryTx } from '../treasury-policy';
import { releaseDeposits } from './deposit-links';

export const DEPOSIT_CANCEL_REASON = 'Deposit cancelled by admin';
const usedError = () => new AppError('This deposit is already used on a delivered invoice. Post a sales return instead. / استُعمل هذا العربون على فاتورة مسلّمة. سجّل مرتجع مبيعات.', 409, 'DEPOSIT_USED');

/** Admin only: takes the deposit off its undelivered invoice and pays back everything still refundable, in one save. */
export async function cancelDeposit(tx: TreasuryTx, input: { advanceId: string; branchId: string; userId: string; boxId: string; requestId: string }):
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
    if (advance.refunds.length || advance.payment?.voidedAt) throw new AppError('This deposit was already refunded or reversed / سبق رد هذا العربون أو إلغاؤه', 409, 'DEPOSIT_REFUNDED');
    throw usedError();
  }
  const refunded = moneyToApiString(held, advance.currency);
  await refundCustomerAdvance(tx, { advanceId: advance.id, customerId: advance.customerId, branchId: input.branchId, userId: input.userId, amount: refunded,
    boxId: input.boxId, businessDate: todayInBusinessTimezone(), reason: DEPOSIT_CANCEL_REASON, requestId: input.requestId });
  return { advanceId: advance.id, refunded, currency: advance.currency };
}
