import type { OutboxRow } from '../offline/outbox';

/** How far back a same-supplier, same-amount payment counts as "already done". */
export const DUPLICATE_PAYMENT_WINDOW_MS = 24 * 60 * 60_000;

export interface PaymentIdentity {
  supplierId: string;
  /** Formatted like the payload: 2 decimals for USD, whole for LBP. */
  amount: string;
  currency: string;
}

export interface EarlierPayment {
  at: string;
  /** True while the shop PC has not recorded it yet. */
  waiting: boolean;
}

export const paymentAmount = (amount: number, currency: string) =>
  currency === 'LBP' ? amount.toFixed(0) : amount.toFixed(2);

/**
 * The newest supplier payment from this phone for the same supplier, amount
 * and currency in the last 24 hours. Refused, failed and revoked actions do
 * not count: they were never recorded on the shop PC.
 */
export function findEarlierSupplierPayment(
  rows: OutboxRow[],
  input: PaymentIdentity,
  now = Date.now()
): EarlierPayment | null {
  let found: EarlierPayment | null = null;
  for (const row of rows) {
    if (row.type !== 'supplier_payment.create' || row.archived) continue;
    if (row.local_status === 'refused' || row.local_status === 'failed') continue;
    const created = Date.parse(row.created_at);
    if (!Number.isFinite(created) || now - created > DUPLICATE_PAYMENT_WINDOW_MS) continue;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (
      payload.supplierId !== input.supplierId ||
      payload.currency !== input.currency ||
      payload.amount !== input.amount
    )
      continue;
    if (!found || Date.parse(found.at) < created)
      found = { at: row.created_at, waiting: row.local_status !== 'applied' };
  }
  return found;
}

/** Payments recorded straight on the shop PC (Wi-Fi mode) during this app session. */
const lanPayments: (PaymentIdentity & { at: string })[] = [];

export function rememberLanPayment(input: PaymentIdentity, now = new Date()) {
  lanPayments.push({ ...input, at: now.toISOString() });
}

export function findEarlierLanPayment(input: PaymentIdentity, now = Date.now()): EarlierPayment | null {
  for (let index = lanPayments.length - 1; index >= 0; index -= 1) {
    const row = lanPayments[index]!;
    if (now - Date.parse(row.at) > DUPLICATE_PAYMENT_WINDOW_MS) break;
    if (row.supplierId === input.supplierId && row.amount === input.amount && row.currency === input.currency)
      return { at: row.at, waiting: false };
  }
  return null;
}

/** Test helper. */
export function resetLanPayments() {
  lanPayments.length = 0;
}
