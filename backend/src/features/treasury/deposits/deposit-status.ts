import type { PrepaidPurchaseStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

/** Worked out from uses, refunds and delivery each time; never stored, so reversing a delivery corrects it. */
export type DepositStatus = 'HELD' | 'PARTLY_USED' | 'USED' | 'REFUNDED' | 'VOIDED' | 'REFUND_NOT_RECORDED';

/** usedDelivered: used on a delivered invoice, or on a debt or plan with no sale. */
export function depositStatus(input: { received: Decimal; usedDelivered: Decimal; refunded: Decimal; voided: boolean }): { status: DepositStatus; refundable: Decimal } {
  if (input.voided) return { status: 'VOIDED', refundable: new Decimal(0) };
  const refundable = input.received.minus(input.usedDelivered).minus(input.refunded);
  if (refundable.lte(0)) return { status: input.refunded.gt(0) ? 'REFUNDED' : 'USED', refundable: new Decimal(0) };
  return { status: input.usedDelivered.gt(0) ? 'PARTLY_USED' : 'HELD', refundable };
}

export function oldPrepaidStatus(input: { status: PrepaidPurchaseStatus; cancelled: boolean; paid: Decimal }): DepositStatus {
  if (input.cancelled) return input.paid.gt(0) ? 'REFUND_NOT_RECORDED' : 'VOIDED';
  return input.status === 'DELIVERED' ? 'USED' : 'HELD';
}
