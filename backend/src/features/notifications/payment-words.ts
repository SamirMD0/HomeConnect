import { formatMoney } from '../../../../shared/money-format';

/** "$150.00" or "150,000 LBP": the amount in the currency it was paid in. */
export function paidAmount(amount: { toFixed(places: number): string } | string, currency: string | null | undefined) {
  const value = typeof amount === 'string' ? amount : amount.toFixed(2);
  return formatMoney(value, currency === 'LBP' ? 'LBP' : 'USD');
}

/**
 * How the bell and Recent activity name a customer payment:
 * "Ahmad Khalil paid $150.00 · Barja". The branch is left out when unknown.
 */
export function customerPaidTitle(input: { customerName: string | null | undefined; amount: { toFixed(places: number): string } | string;
  currency: string | null | undefined; branchName?: string | null }) {
  const who = input.customerName?.trim() || 'Walk-in customer';
  return [`${who} paid ${paidAmount(input.amount, input.currency)}`, input.branchName?.trim() || null].filter(Boolean).join(' · ');
}

/** A new customer debt: "Ahmad Khalil owes $150.00 · Barja". */
export function customerOwesTitle(input: { customerName: string; amount: { toFixed(places: number): string } | string;
  currency: string | null | undefined; branchName?: string | null; plan?: boolean }) {
  const what = input.plan ? 'installment plan' : 'new debt';
  return [`${input.customerName.trim()} owes ${paidAmount(input.amount, input.currency)} (${what})`, input.branchName?.trim() || null].filter(Boolean).join(' · ');
}

/** The desktop route of a customer's profile; the phone maps it to its own customer screen. */
export const customerRoute = (customerId: string) => `/customers/${customerId}`;
