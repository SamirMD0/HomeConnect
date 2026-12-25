import { depositInvoiceText, type DepositRow, type DepositStatus } from '@shared/deposits';
import { formatMoney } from '@shared/money-format';
import { cleanAmount, CURRENCIES, type Currency, type StatusTone, type TreasuryBox } from '../funds/funds-model';
import { displayDate } from '../kit/dates';
import { unfinished, type OutboxRow } from '../offline/outbox';
import { FOLLOW_UP_MS } from '../offline/outbox-wake';

/** Deposits on the phone, as plain data so it can be tested. The PC decides what each row allows and checks every action. */
export type DepositRowAction = 'use' | 'remove' | 'cancel' | 'deliver' | 'convert';

const STATUS: Record<DepositStatus, { label: string; tone: StatusTone }> = {
  HELD: { label: 'Held', tone: 'brand' },
  PARTLY_USED: { label: 'Partly used', tone: 'brand' },
  USED: { label: 'Used', tone: 'success' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
  VOIDED: { label: 'Reversed', tone: 'neutral' },
  REFUND_NOT_RECORDED: { label: 'Cancelled, refund not recorded', tone: 'warning' },
};

export function depositView(row: DepositRow): { name: string; line: string; amount: string; pill: { label: string; tone: StatusTone } } {
  const left = row.status === 'PARTLY_USED' ? ` · ${formatMoney(row.left, row.currency)} left` : '';
  return { name: row.customer.name, line: `${depositInvoiceText(row)} · ${displayDate(row.date)}`, amount: formatMoney(row.amount, row.currency) + left, pill: STATUS[row.status] };
}

/** What a refund gives back. An old prepaid may hold both currencies, each paid from its own box. */
export function refundText(row: DepositRow): { label: string; amount: string; currency: Currency }[] {
  const currencies = CURRENCIES.filter((currency) => row.refund[currency]);
  return currencies.map((currency) => ({ label: currencies.length > 1 ? `Give back ${currency}` : 'Give back', amount: formatMoney(row.refund[currency]!, currency), currency }));
}

/** The action a sheet sends, or null while something is still to be chosen. It names the amount and invoice shown, so the PC can refuse when they changed. */
export function rowRequest(action: 'use' | 'remove' | 'cancel', row: DepositRow, chosen: { invoiceId?: string; boxes?: Partial<Record<Currency, string>> }) {
  const customerId = row.customer.id, about = (what: string) => `${what} · ${row.customer.name}`;
  if (action === 'use')
    return chosen.invoiceId ? { type: 'deposit.use' as const, payload: { customerId, depositId: row.id, salesOrderId: chosen.invoiceId }, summary: about('Deposit on invoice') } : null;
  if (action === 'remove') return { type: 'deposit.release' as const, payload: { customerId, depositId: row.id, ...(row.invoice?.orderId && !row.invoice.delivered ? { salesOrderId: row.invoice.orderId } : {}) }, summary: about('Deposit removed from invoice') };
  const boxes = chosen.boxes ?? {};
  if (refundText(row).some(({ currency }) => !boxes[currency])) return null;
  return row.kind === 'OLD_PREPAID'
    ? { type: 'deposit.cancel_old' as const, payload: { customerId, prepaidId: row.id, boxIds: boxes, refund: row.refund }, summary: about('Deposit refund') }
    : { type: 'deposit.cancel' as const, payload: { customerId, depositId: row.id, boxId: boxes[row.currency]!, refund: row.refund[row.currency]! }, summary: about('Deposit refund') };
}

/**
 * What a row offers. A saved copy carries an admin's `can`, so removing and refunding are
 * narrowed to admins here. Old prepaid deliveries are recorded on the PC, over the shop Wi-Fi.
 */
export function rowActions(row: DepositRow, context: { admin: boolean; cloud: boolean; busy: boolean }): DepositRowAction[] {
  if (context.busy) return [];
  const admin = context.admin, onWifi = admin && !context.cloud;
  return [
    ...(row.can.useOnInvoice ? ['use' as const] : []),
    ...(onWifi && row.can.deliver ? ['deliver' as const] : []),
    ...(onWifi && row.can.convert ? ['convert' as const] : []),
    ...(admin && row.can.removeFromInvoice ? ['remove' as const] : []),
    ...(admin && row.can.cancel ? ['cancel' as const] : []),
  ];
}

/** The PC did it, but sends the changed records a moment later: the phone has them only after a sync that follows. */
const notReadYet = (row: Pick<OutboxRow, 'local_status' | 'updated_at'>, syncedAt: string | null) =>
  row.local_status === 'applied' && (Date.parse(syncedAt ?? '') || 0) < Date.parse(row.updated_at) + FOLLOW_UP_MS;

/** Deposits an action already uses, removes or refunds: the saved row is out of date until the PC answers and the phone has read the result. */
export function busyDeposits(rows: Pick<OutboxRow, 'type' | 'payload' | 'local_status' | 'updated_at'>[], syncedAt: string | null): Set<string> {
  const busy = new Set<string>();
  for (const row of rows) {
    const sale = row.type === 'sales_order.new_sale';
    if (!(unfinished(row as OutboxRow) || notReadYet(row, syncedAt)) || !(sale || ['deposit.use', 'deposit.release', 'deposit.cancel', 'deposit.cancel_old'].includes(row.type))) continue;
    const payload = JSON.parse(row.payload) as { depositId?: string; prepaidId?: string; deposits?: { advanceId: string }[] };
    for (const id of sale ? (payload.deposits ?? []).map((deposit) => deposit.advanceId) : [payload.depositId ?? payload.prepaidId]) if (id) busy.add(id);
  }
  return busy;
}

/** The customer's deposits a sale in this branch may use now. */
export const usableDeposits = (rows: DepositRow[], context: { customerId: string; branchId: string; busy: Set<string> }): DepositRow[] =>
  rows.filter((row) => row.kind === 'DEPOSIT' && row.customer.id === context.customerId && row.branchId === context.branchId
    && row.can.useOnInvoice && Number(row.free) > 0 && !context.busy.has(row.id));

/** Boxes a refund can be paid from: this branch and currency, and no one else's own cash. */
export function refundBoxes(boxes: TreasuryBox[], context: { branchId: string; userId: string; currency: Currency }): TreasuryBox[] {
  return boxes
    .filter((box) => box.isActive && box.branchId === context.branchId && box.currency === context.currency && (box.kind !== 'CUSTODY' || box.ownerUserId === context.userId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type DepositMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';
export interface DepositForm {
  customerId: string | null; invoiceId: string | null; amount: string; currency: Currency; method: DepositMethod; boxId: string | null; note: string;
  /** Shown to an admin only; staff money is dated the day it reaches the PC. */
  date: string;
}

/** The PC's own rule for a receipt: cash goes to your own cash, card and transfer to a bank box, and only an admin may choose another one. */
export function receiptBoxes(boxes: TreasuryBox[], context: { admin: boolean; branchId: string; currency: Currency; method: DepositMethod }): TreasuryBox[] {
  if (!context.admin || context.method === 'CASH') return [];
  return boxes
    .filter((box) => box.isActive && box.branchId === context.branchId && box.currency === context.currency && (context.method === 'OTHER' ? box.kind !== 'CHEQUE_WALLET' : box.kind === 'BANK'))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function extraText(form: Pick<DepositForm, 'amount' | 'currency'>, invoice: { balance: string; currency: Currency } | undefined): string | null {
  const extra = invoice?.currency === form.currency ? Number(form.amount.replace(/,/g, '')) - Number(invoice.balance) : 0;
  return extra >= 0.005 ? `The extra ${formatMoney(extra.toFixed(2), form.currency)} stays on the customer's account.` : null;
}

export const addDepositRoute = (customerId?: string) => ({ pathname: '/(tabs)/sell/deposits/new' as const, params: customerId ? { customerId } : {} });

export function depositPayload(form: DepositForm, admin: boolean) {
  if (!form.customerId) throw new Error('Choose the customer.');
  const amount = /^0*(?:\.0*)?$/.test(form.amount.trim()) ? null : cleanAmount(form.amount);
  if (!amount) throw new Error('Enter the deposit amount.');
  if (admin && form.method === 'OTHER' && !form.boxId) throw new Error('Choose the box.');
  const note = form.note.trim();
  return {
    customerId: form.customerId, amount, currency: form.currency, paymentMethod: form.method,
    ...(form.boxId ? { boxId: form.boxId } : {}), ...(form.invoiceId ? { salesOrderId: form.invoiceId } : {}),
    ...(note ? { note } : {}), ...(admin && form.date ? { businessDate: form.date } : {}),
  };
}

/** "Ahmad has a $100.00 deposit". The name is isolated, so an Arabic one cannot reorder the sentence. */
export const depositOffer = (row: { customer: { name: string }; free: string; currency: Currency }): string =>
  `\u2068${row.customer.name}\u2069 has a ${formatMoney(row.free, row.currency)} deposit`;
