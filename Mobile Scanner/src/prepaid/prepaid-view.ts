/** Prepaid list/detail display helpers. Figures are the PC's own. */
import { formatMoney } from '@shared/money-format';
import type { KitTone } from '../kit/tone';
import type { PrepaidPurchase, PrepaidStatus, PrepaidStatusFilter } from './prepaid';

export function prepaidTone(status: PrepaidStatus): KitTone {
  return status === 'DELIVERED' ? 'success' : status === 'CANCELLED' ? 'neutral' : 'warning';
}

/** The PC filters prepaid items by status, so each chip is a server filter. */
export const prepaidChips: { value: PrepaidStatusFilter; label: string }[] = [
  { value: 'PENDING', label: 'Waiting' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'ALL', label: 'All' },
];

/** Row: item, then "$300 of $900 · customer", with what is left on the right. */
export function prepaidRow(item: PrepaidPurchase) {
  return {
    title: item.itemName,
    // Amounts first: a line that starts with an Arabic name reorders the figures.
    meta: `${formatMoney(item.amountPaid)} of ${formatMoney(item.fullAmount)} · ${item.customer.name.trim()}`,
    amount: item.isFullyPaid || item.status !== 'PENDING' ? undefined : formatMoney(item.remainingToCollect),
    tone: prepaidTone(item.status) === 'success' || item.isFullyPaid ? ('success' as const) : ('warning' as const),
  };
}
