import type { Currency } from './lookup-contracts';

/** What /treasury/deposits answers, on the PC and on the phones. */
export type DepositStatus = 'HELD' | 'PARTLY_USED' | 'USED' | 'REFUNDED' | 'VOIDED' | 'REFUND_NOT_RECORDED';

export interface DepositRow {
  kind: 'DEPOSIT' | 'OLD_PREPAID';
  id: string;
  branchId: string;
  customer: { id: string; name: string; phone: string };
  /** null means "No invoice yet". An old prepaid purchase gives its item name with orderId null. */
  invoice: { orderId: string | null; number: string | null; label: string; delivered: boolean } | null;
  /** `left` can still be refunded; `free` is the part of it that is on no invoice yet. */
  amount: string;
  left: string;
  free: string;
  currency: Currency;
  date: string;
  status: DepositStatus;
  imported: boolean;
  /** What cancelling pays back, by currency; one cash box is asked for each. */
  refund: Partial<Record<Currency, string>>;
  can: { useOnInvoice: boolean; removeFromInvoice: boolean; cancel: boolean; deliver: boolean; convert: boolean };
}

export interface DepositPage {
  items: DepositRow[];
  summary: { held: { USD: string; LBP: string }; count: number };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export type DepositFilter = 'HELD' | 'USED' | 'REFUNDED' | 'ALL';
export interface DepositQuery { status: DepositFilter; search?: string; customerId?: string; page?: number; pageSize?: number }

/** An undelivered invoice that still has a balance. */
export interface DepositInvoice { id: string; number: string; label: string; currency: Currency; balance: string; status: string }

/** "SO-104 · Fridge", an old record's item name, or "No invoice yet". */
export const invoiceText = (invoice: Pick<NonNullable<DepositRow['invoice']>, 'number' | 'label'> | null) =>
  invoice ? [invoice.number, invoice.label].filter(Boolean).join(' · ') : 'No invoice yet';

/** The same for a saved deposit: one already given back is not waiting for an invoice. */
export const depositInvoiceText = (row: Pick<DepositRow, 'invoice' | 'status'>) =>
  !row.invoice && row.status === 'REFUNDED' ? 'No invoice' : invoiceText(row.invoice);

/** One customer's deposits and undelivered invoices, sent to the phones on the customer record. `can` is an admin's. */
export interface CustomerDeposits { rows: DepositRow[]; invoices: DepositInvoice[] }
