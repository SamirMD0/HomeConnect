import type { BadgeTone } from '../../../components/ui';
import type {
  SalesOrder,
  SalesOrderFulfillmentStatus,
  SalesOrderPaymentStatus,
} from '../types/sales-orders.types';

export const FULFILLMENT_TONES: Record<SalesOrderFulfillmentStatus, BadgeTone> = {
  DRAFT: 'neutral', CONFIRMED: 'info', PREPARING: 'brand', READY_FOR_DELIVERY: 'brand',
  OUT_FOR_DELIVERY: 'info', DELIVERED: 'success', PARTIALLY_RETURNED: 'warning', CANCELLED: 'danger', RETURNED: 'warning',
};
export const PAYMENT_TONES: Record<SalesOrderPaymentStatus, BadgeTone> = {
  UNPAID: 'danger', PARTIALLY_PAID: 'warning', PAID: 'success',
};
export const NEXT_FULFILLMENT_STATUS: Partial<Record<SalesOrderFulfillmentStatus, SalesOrderFulfillmentStatus>> = {
  DRAFT: 'CONFIRMED', CONFIRMED: 'PREPARING', PREPARING: 'READY_FOR_DELIVERY',
  READY_FOR_DELIVERY: 'OUT_FOR_DELIVERY', OUT_FOR_DELIVERY: 'DELIVERED',
};

type SalesOrderPaymentView = Pick<SalesOrder, 'paymentStatus' | 'settlement' | 'debt' | 'depositsApplied' | 'balanceAfterDeposits'>;

/** The saved status counts only money taken at the counter, so a deposit used on the order is added here. */
export function salesOrderDisplayPaymentStatus(order: SalesOrderPaymentView): SalesOrderPaymentStatus {
  if (isPaidSalesOrderDebt(order)) return 'PAID';
  if (Number(order.depositsApplied ?? 0) > 0) return Number(order.balanceAfterDeposits) > 0 ? 'PARTIALLY_PAID' : 'PAID';
  return order.paymentStatus;
}

export function shouldShowSalesOrderSettlement(order: SalesOrderPaymentView): boolean {
  return order.settlement !== 'NONE' && !isPaidSalesOrderDebt(order);
}

function isPaidSalesOrderDebt(order: SalesOrderPaymentView): boolean {
  return order.settlement === 'DEBT' && order.debt?.status === 'PAID';
}
