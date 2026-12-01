/** New-order screen helpers (no React Native). */
import { formatMoney } from '@shared/money-format';
import type { OrderForm, OrderPayload } from './contracts';

/**
 * Second line of a review item: "1 × $4.00", plus "· $1.00 off" when there is
 * a discount. No line total: the PC calculates totals and VAT.
 */
export function reviewLine(
  item: Pick<OrderPayload['items'][number], 'quantity' | 'unitPrice' | 'discountAmount'>,
  currency: OrderPayload['currency']
) {
  const base = `${item.quantity} × ${formatMoney(item.unitPrice, currency)}`;
  return Number(item.discountAmount) > 0 ? `${base} · ${formatMoney(item.discountAmount, currency)} off` : base;
}

export const channelLabels = [
  ['SHOP_DIRECT', 'In shop'],
  ['SHOP_DELIVERY', 'Delivery'],
  ['PHONE_ORDER', 'Phone order'],
] as const satisfies readonly (readonly [OrderForm['salesChannel'], string])[];

export const deliveryTaxLabels = [
  ['STANDARD', 'Standard VAT'],
  ['ZERO_RATED', 'Zero rated'],
  ['EXEMPT', 'Exempt'],
] as const satisfies readonly (readonly [OrderForm['deliveryTaxTreatment'], string])[];

/**
 * What to do with `?customerId=` from a customer profile:
 * - 'fill': the draft has no customer yet, so start with this one;
 * - 'offer': the saved draft is for someone else; keep it and offer a switch;
 * - 'none': nothing to do (no param, same customer, not editable, or not loaded).
 */
export function prefillAction(
  form: Pick<OrderForm, 'customerId'> | null | undefined,
  phase: string | undefined,
  wanted: { id: string } | undefined
): 'fill' | 'offer' | 'none' {
  if (!form || !wanted || phase !== 'editing') return 'none';
  if (!form.customerId) return 'fill';
  return form.customerId === wanted.id ? 'none' : 'offer';
}
