/** Orders list and order detail as plain data. Every amount is the PC's own. */
import { formatMoney } from '@shared/money-format';
import type { SalesOrderRead } from '@shared/lookup-contracts';
import type { KitTone } from '../kit/tone';
import { shortDate } from '../customers/customer-model';
import type { SalesOrderSummary } from '../api/sales-orders-api';

/**
 * Orders KPI tiles, straight from the PC's summary. Sales covers the date
 * range; the unpaid and part-paid counts are the PC's backlog (any date), so
 * their labels say "all" and tapping them sets the matching payment chip.
 */
export function orderKpis(summary: SalesOrderSummary, payment: string) {
  return [
    { key: 'sales', label: `Sales · ${summary.periodOrders} ${summary.periodOrders === 1 ? 'order' : 'orders'}`, value: formatMoney(summary.periodSales), chip: undefined as undefined | 'UNPAID' | 'PARTIALLY_PAID' },
    { key: 'unpaid', label: 'Unpaid · all', value: String(summary.unpaidOrders), tone: 'danger' as const, chip: 'UNPAID' as const, active: payment === 'UNPAID' },
    { key: 'partial', label: 'Part paid · all', value: String(summary.partialPayments), tone: 'warning' as const, chip: 'PARTIALLY_PAID' as const, active: payment === 'PARTIALLY_PAID' },
  ];
}

export type PaymentChip = 'all' | 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
/** The orders API filters by paymentStatus, so these chips filter on the PC. */
export const paymentChips: { value: PaymentChip; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'UNPAID', label: 'Unpaid' },
  { value: 'PARTIALLY_PAID', label: 'Part paid' },
  { value: 'PAID', label: 'Paid' },
];

const FULFILLMENT = ['DRAFT', 'CONFIRMED', 'PREPARING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PARTIALLY_RETURNED', 'CANCELLED', 'RETURNED'];
export const humanStatus = (value: string) => {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const fulfillmentOptions = [{ value: '', label: 'Any' }, ...FULFILLMENT.map((value) => ({ value, label: humanStatus(value) }))];

export function paymentTone(status: string): KitTone {
  if (status === 'PAID') return 'success';
  if (status === 'PARTIALLY_PAID') return 'warning';
  if (status === 'UNPAID') return 'danger';
  return 'neutral';
}
export function fulfillmentTone(status: string): KitTone {
  if (/CANCEL|RETURN/.test(status)) return 'neutral';
  if (status === 'DELIVERED') return 'success';
  if (/READY|OUT_FOR/.test(status)) return 'brand';
  return 'warning';
}

/** What is left to pay, after any deposit used on the order. */
export const orderLeft = (order: Pick<SalesOrderRead, 'remainingAmount' | 'balanceAfterDeposits'>) => order.balanceAfterDeposits ?? order.remainingAmount;
/** The saved status counts only money taken at the counter; a deposit used on the order is added here, as on the PC. */
export function orderPaymentStatus(order: Pick<SalesOrderRead, 'paymentStatus' | 'depositsApplied' | 'balanceAfterDeposits'>) {
  if (Number(order.depositsApplied ?? 0) <= 0) return order.paymentStatus;
  return Number(order.balanceAfterDeposits) > 0 ? 'PARTIALLY_PAID' : 'PAID';
}

/** List row: "SO-1042 · Rami Haddad", "28 Nov · Delivered", total, payment pill. */
export function orderRow(order: SalesOrderRead) {
  const payment = orderPaymentStatus(order);
  return {
    name: `${order.orderNumber} · ${order.customer?.name ?? 'Walk-in'}`,
    meta: `${shortDate(order.orderDate)} · ${humanStatus(order.fulfillmentStatus)}`,
    amount: formatMoney(order.totalAmount, order.currency),
    amountTone: undefined as KitTone | undefined,
    pill: { label: humanStatus(payment), tone: paymentTone(payment) },
  };
}

/** "2 × $150.00" with the PC's unit price. */
export const lineDetail = (quantity: number, unitPrice: string, currency: SalesOrderRead['currency']) =>
  `${quantity} × ${formatMoney(unitPrice, currency)}`;
