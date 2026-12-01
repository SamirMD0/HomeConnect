import type { BillRead, PurchaseRead, SupplierRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import type { KitTone } from '../kit/tone';
import { displayDate } from '../kit/dates';

/**
 * Suppliers hub and profile, as plain data. Balances are the PC's own
 * figures: positive = we owe the supplier, negative = credit in our favour.
 * The phone only reads the sign and drops it for display; it never adds.
 */

/** The suppliers list filters by archived state only (no balance filter on the PC). */
export type SupplierChip = 'all' | 'archived';
export const supplierChips: { value: SupplierChip; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'archived', label: 'Archived' },
];
export const chipQuery = (chip: SupplierChip): { isActive?: 'false' } => (chip === 'archived' ? { isActive: 'false' } : {});

export type SupplierSort = 'name' | 'balance' | 'newest';
export const supplierSortOptions: { value: SupplierSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'balance', label: 'Biggest balance' },
  { value: 'newest', label: 'Newest' },
];
export function sortParams(sort: string): { sortBy: 'name' | 'balance' | 'createdAt'; sortOrder: 'asc' | 'desc' } {
  if (sort === 'balance') return { sortBy: 'balance', sortOrder: 'desc' };
  if (sort === 'newest') return { sortBy: 'createdAt', sortOrder: 'desc' };
  return { sortBy: 'name', sortOrder: 'asc' };
}

const unsigned = (value: string) => value.replace(/^-/, '');
const sign = (value: string | null | undefined) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.sign(number) : 0;
};

export type BalanceView = { label: string; amount: string; tone?: KitTone };

/** "We owe $120.00" (amber), "Credit in our favour $40.00" (green) or settled. */
export function balanceView(balance: string): BalanceView {
  const direction = sign(balance);
  if (direction > 0) return { label: 'We owe', amount: formatMoney(balance), tone: 'warning' };
  if (direction < 0) return { label: 'Credit in our favour', amount: formatMoney(unsigned(balance)), tone: 'success' };
  return { label: 'Settled', amount: formatMoney('0.00') };
}

export type SupplierRowView = {
  meta: string;
  amount?: string;
  amountTone?: KitTone;
  pill?: { label: string; tone: KitTone };
};

/** Hub row: company (or phone) on the meta line, balance on the right. */
export function supplierRow(supplier: Pick<SupplierRead, 'companyName' | 'phone' | 'balance' | 'isActive'>): SupplierRowView {
  const view = balanceView(supplier.balance);
  const meta = [supplier.companyName, supplier.phone].filter(Boolean).join(' · ') || 'No contact';
  return {
    meta: sign(supplier.balance) < 0 ? `${meta} · credit` : meta,
    amount: view.amount,
    amountTone: view.tone,
    pill: supplier.isActive ? undefined : { label: 'Archived', tone: 'neutral' },
  };
}

/**
 * Hero progress: the paid share of what was billed, for the bar width only.
 * The legend prints the PC's own totals; credits show as a chip when the PC
 * sends any. We owe itself is the PC's balance, never billed − paid here.
 */
export function paidProgress(summary: NonNullable<SupplierRead['summary']>) {
  const billed = Number(summary.totalOwed),
    paid = Number(summary.totalPaid);
  const ratio = Number.isFinite(billed) && billed > 0 && Number.isFinite(paid) ? Math.max(0, Math.min(1, paid / billed)) : 0;
  return {
    ratio,
    legend: `Paid ${formatMoney(summary.totalPaid)} of ${formatMoney(summary.totalOwed)} billed`,
    credits: sign(summary.totalCredit) > 0 ? `Credits ${formatMoney(summary.totalCredit)}` : undefined,
  };
}

const statusWords: Record<string, string> = { ACTIVE: 'Active', REMOVED: 'Removed' };
export const purchaseStatus = (status: string) => statusWords[status] ?? status.charAt(0) + status.slice(1).toLowerCase();

/** Purchases tab row: receipt (or description), date and status, total. */
export function purchaseRow(purchase: PurchaseRead) {
  return {
    title: purchase.receiptNumber ? `Receipt ${purchase.receiptNumber}` : purchase.description || 'Purchase',
    meta: [displayDate(purchase.transactionDate), purchase.status !== 'ACTIVE' ? purchaseStatus(purchase.status) : null, purchase.supplierReceivingId ? 'Stock received' : null]
      .filter(Boolean)
      .join(' · '),
    amount: formatMoney(purchase.amount, purchase.currency ?? 'USD'),
    muted: purchase.status !== 'ACTIVE',
  };
}

/** A bill photo is matched once it is linked to a purchase or a payment. */
export function billStatus(bill: Pick<BillRead, 'supplierReceivingId' | 'supplierTransactionId'>): { label: string; tone: KitTone } {
  return bill.supplierReceivingId || bill.supplierTransactionId ? { label: 'Matched', tone: 'success' } : { label: 'Not matched', tone: 'warning' };
}

export type SupplierTab = 'purchases' | 'bills' | 'statement' | 'info';
export const supplierTabs: SupplierTab[] = ['purchases', 'bills', 'statement', 'info'];
export const tabFromParam = (value: string | undefined): SupplierTab =>
  supplierTabs.includes(value as SupplierTab) ? (value as SupplierTab) : 'purchases';
