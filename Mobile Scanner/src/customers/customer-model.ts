/**
 * What the Customers hub and profile show, as plain data (no React Native).
 * Amounts are the PC's own figures, formatted; nothing is added up here.
 */
import { formatMoney } from '@shared/money-format';
import type { CustomerFinancialRead, CustomerRead, StatementRead } from '@shared/lookup-contracts';
import type { CustomerListFilter, CustomerListSort } from '../api/customers-api';
import type { KitTone } from '../kit/tone';
import type { TimelineEntry } from '../kit/Timeline';
import { displayDate } from '../kit/dates';

/** The redesign's one date format ("30 Nov", or "30 Nov 2025" in another year). */
export const shortDate = (value: string | null | undefined) => displayDate(value);

const positive = (value: string | null | undefined) => Number(value ?? 0) > 0;

export const tierLabels: Record<string, string> = {
  CRITICAL: 'Critical',
  SEVERE: 'Severe',
  LATE: 'Late',
  WATCH: 'Watch',
  CURRENT: 'Current',
  NO_ACTIVITY: 'No activity',
};
export const tierTone: Record<string, KitTone> = {
  CRITICAL: 'danger',
  SEVERE: 'danger',
  LATE: 'danger',
  WATCH: 'warning',
  CURRENT: 'neutral',
  NO_ACTIVITY: 'neutral',
};

export type CustomerRowView = {
  meta: string;
  amount?: string;
  amountTone?: KitTone;
  ring?: KitTone;
  pill?: { label: string; tone: KitTone };
};

/**
 * One customer row: the meta line says why the customer matters (late,
 * due soon, last paid), chosen from the PC's projection. Older PCs that send
 * only the tier fall back to the tier label (§7.1 fallback).
 */
export function customerRow(customer: CustomerRead): CustomerRowView {
  const f = customer.financial;
  if (!customer.isActive) return { meta: 'Archived', amount: f ? formatMoney(f.outstanding) : undefined, pill: { label: 'Archived', tone: 'neutral' } };
  if (!f) return { meta: 'No balance info' };
  const late = positive(f.overdueAmount);
  const tone = tierTone[f.tier] ?? 'neutral';
  const amount = formatMoney(f.outstanding);
  if (late) {
    const parts = [
      f.overdueItemCount ? `${f.overdueItemCount} late` : 'Late',
      f.maxOverdueDays ? `${f.maxOverdueDays} days` : undefined,
    ].filter(Boolean);
    return {
      meta: parts.join(' · '),
      amount,
      amountTone: 'danger',
      // Late is red, like the amount; the pill keeps the PC's standing (Watch = amber).
      ring: 'danger',
      pill: { label: tierLabels[f.tier] ?? 'Late', tone: tone === 'neutral' ? 'warning' : tone },
    };
  }
  if (!positive(f.outstanding))
    return {
      meta: f.lastPaymentDate ? `Paid up · last ${shortDate(f.lastPaymentDate)}` : 'Paid up',
      amount,
    };
  if (f.nextDueDate) return { meta: `Due ${shortDate(f.nextDueDate)}`, amount, ring: dueSoon(f.nextDueDate) ? 'warning' : undefined };
  if (f.lastPaymentDate) return { meta: `Last paid ${shortDate(f.lastPaymentDate)}`, amount };
  return { meta: tierLabels[f.tier] ?? 'Owes', amount };
}

/** Due within 7 days of `today` (both `YYYY-MM-DD`). Only colours the ring. */
export function dueSoon(date: string, today = new Date().toISOString().slice(0, 10)) {
  const days = (Date.parse(date.slice(0, 10)) - Date.parse(today)) / 86_400_000;
  return days >= 0 && days <= 7;
}

export type HubChip = 'all' | 'late' | 'paid' | 'archived';
/**
 * Status chips the list API can honour on the server, so no money is
 * filtered on the phone. The cloud copy only knows archived/not.
 * Not shown: Due soon, Prepaid (no server filter; see the report).
 */
export function hubChips(cloud: boolean): { value: HubChip; label: string }[] {
  return cloud
    ? [
        { value: 'all', label: 'All' },
        { value: 'archived', label: 'Archived' },
      ]
    : [
        { value: 'all', label: 'All' },
        { value: 'late', label: 'Late' },
        { value: 'paid', label: 'Paid up' },
        { value: 'archived', label: 'Archived' },
      ];
}

/** Server query for a chip (+ the Owed KPI, which means "owes money"). */
export function chipQuery(chip: HubChip | 'owing', cloud: boolean): { filter?: CustomerListFilter; isActive?: boolean } {
  if (chip === 'archived') return cloud ? { isActive: false } : { filter: 'inactive' };
  if (cloud) return {};
  if (chip === 'late') return { filter: 'overdue' };
  if (chip === 'paid') return { filter: 'noDebt' };
  if (chip === 'owing') return { filter: 'withBalance' };
  return {};
}

export const sortOptions: { value: CustomerListSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'outstanding', label: 'Balance' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'lastPayment', label: 'Last payment' },
];

/* ---------- Profile ---------- */

type Summary = CustomerFinancialRead['summary'];

/** Deposits come as a negative admin debt; show the PC's figure without its sign. */
export const depositHeld = (summary: Summary) =>
  summary.totalPrepaidAdminDebt && summary.totalPrepaidAdminDebt !== '0' && summary.totalPrepaidAdminDebt !== '0.00'
    ? summary.totalPrepaidAdminDebt.replace(/^-/, '')
    : undefined;

/** Display saved native figures separately from the customer's debt. */
export function advanceHeldText(summary: Summary): string | undefined {
  const held = summary.advanceHeld;
  if (!held) return undefined;
  const values = (['USD', 'LBP'] as const).filter(currency => positive(held[currency])).map(currency => formatMoney(held[currency], currency));
  return values.length ? values.join(' · ') : undefined;
}

/** Up to 3 facts under the hero: late, next due, deposit or last payment. */
export function profileChips(summary: Summary): { label: string; tone?: KitTone }[] {
  const chips: { label: string; tone?: KitTone }[] = [];
  if (positive(summary.overdueAmount)) chips.push({ label: `Late ${formatMoney(summary.overdueAmount!)}`, tone: 'danger' });
  const advance = advanceHeldText(summary);
  if (advance) chips.push({ label: `Advance held ${advance}`, tone: 'success' });
  if (summary.nextDueDate)
    chips.push({ label: `Next ${shortDate(summary.nextDueDate)} ${formatMoney(summary.nextDueAmount)}`, tone: 'brand' });
  const deposit = depositHeld(summary);
  if (deposit && positive(deposit)) chips.push({ label: `Deposit ${formatMoney(deposit)}`, tone: 'warning' });
  if (summary.lastPaymentDate) chips.push({ label: `Paid ${shortDate(summary.lastPaymentDate)}` });
  return chips.slice(0, 3);
}

/**
 * Activity from the statement: newest first, each entry one line with the
 * PC's running balance. Debts raise the balance (out), payments lower it (in).
 */
export function statementActivity(statement: StatementRead, party: StatementParty = 'customer'): TimelineEntry[] {
  return [...statement.entries].reverse().map((entry) => ({
    id: `${entry.type}:${entry.id}`,
    date: entry.date,
    ...statementText(entry, party),
    amount: formatMoney(entry.baseAmount.replace(/^-/, '')),
    direction: entry.balanceEffect.startsWith('-') ? 'in' : Number(entry.balanceEffect) > 0 ? 'out' : 'none',
    balance: formatMoney(entry.runningBalance),
  }));
}

const typeLabels: Record<string, string> = {
  DEBT: 'Debt',
  INSTALLMENT: 'Installment',
  PAYMENT: 'Payment',
  RETURN: 'Return',
  SUPPLIER_DEBT: 'Bill',
  SUPPLIER_PAYMENT: 'Payment',
  SUPPLIER_CREDIT: 'Credit note',
  SUPPLIER_ADJUSTMENT: 'Adjustment',
};
const typeLabel = (type: string) =>
  typeLabels[type] ?? type.replace(/^SUPPLIER_/, '').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());

export type StatementParty = 'customer' | 'supplier';
// A description that only repeats a receipt number says nothing on its own.
const bare = (text: string, reference: string | null) => !text || /^[#\s\d./-]+$/.test(text) || text === reference;

/**
 * Title and meta for one statement row, from the PC entry's own type,
 * reference and description. Suppliers always lead with the type ("Bill
 * 41003292"); customers keep their description ("Fridge") unless it is only
 * a number, which then reads "Debt 1042".
 */
export function statementText(
  entry: Pick<StatementRead['entries'][number], 'type' | 'description' | 'reference'>,
  party: StatementParty = 'customer'
): { title: string; meta?: string } {
  const text = cleanDescription(entry.description);
  if (text === 'Opening balance') return { title: text, meta: entry.reference ?? undefined };
  const isBare = bare(text, entry.reference);
  const reference = entry.reference ?? (isBare && text ? text.replace(/^#/, '') : null);
  const typed = [typeLabel(entry.type), reference].filter(Boolean).join(' ');
  if (party === 'supplier') return { title: typed, meta: isBare ? undefined : text };
  return isBare ? { title: typed } : { title: text, meta: entry.reference ?? undefined };
}

/** Fallback Activity (cloud or no statement): debts and plans by date, no balance column. */
export function debtActivity(financial: CustomerFinancialRead): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...financial.debts.map((debt) => ({
      id: `debt:${debt.id}`,
      date: debt.dueDate,
      title: cleanDescription(debt.description),
      meta: statusLabel(debt.calculatedStatus),
      amount: formatMoney(debt.originalAmount),
      direction: 'out' as const,
    })),
    ...financial.installmentPlans.map((plan) => ({
      id: `plan:${plan.id}`,
      date: plan.nextDueDate ?? '',
      title: cleanDescription(plan.description),
      meta: 'Plan',
      amount: formatMoney(plan.totalAmount),
      direction: 'out' as const,
    })),
  ].filter((entry) => entry.date);
  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

export function statusLabel(status: string) {
  const text = status.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export function statusTone(status: string): KitTone {
  if (/OVERDUE|LATE|DEFAULT/i.test(status)) return 'danger';
  // PARTIALLY_PAID and UNPAID are still open: only whole "paid" words mean done.
  if (/PARTIAL|DUE/i.test(status)) return 'warning';
  if (/^(PAID|PAID_OFF|COMPLETED?|SETTLED)$/i.test(status)) return 'success';
  return 'neutral';
}

/** First day of the month `back` months before `today`, for the Activity window. */
export function monthsBack(today: string, back: number) {
  const [year, month] = today.split('-').map(Number);
  const date = new Date(year!, month! - 1 - back, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Display only: the PC labels imported balances "Opening balance — import
 * CUSTOMER-DEBTS.csv". The file name means nothing to the reader, so cut the
 * import marker off. The data itself is untouched.
 */
export function cleanDescription(description: string) {
  if (/^import(ed)?\s/i.test(description.trim())) return 'Opening balance';
  const cut = description.replace(/\s*[—–-]\s*import(ed)?\b.*$/i, '').trim();
  return cut || description.trim();
}

export type PlanRow = {
  key: string;
  title: string;
  meta: string;
  /** Remaining balance; omitted once paid (the pill says Paid). */
  amount?: string;
  progress: number;
  tone: KitTone;
  pill: { label: string; tone: KitTone };
  done: boolean;
};

/** Bar colour: red late, green finished, blue in progress. */
export function barTone(status: string): KitTone {
  const tone = statusTone(status);
  return tone === 'danger' || tone === 'success' ? tone : 'brand';
}

/**
 * Plans tab rows: every installment plan and single debt as one progress
 * row. Open items first (plans, then debts, in the PC's order), paid after.
 */
export function planRows(financial: CustomerFinancialRead): PlanRow[] {
  const share = (paid: string, total: string) => {
    const a = Number(paid), b = Number(total);
    return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? Math.max(0, Math.min(1, a / b)) : 0;
  };
  const rows: PlanRow[] = [
    ...financial.installmentPlans.map((plan) => ({
      key: `plan:${plan.id}`,
      title: cleanDescription(plan.description),
      meta: [`${formatMoney(plan.totalPaid)} of ${formatMoney(plan.totalAmount)}`, plan.nextDueDate ? `next ${shortDate(plan.nextDueDate)}` : ''].filter(Boolean).join(' · '),
      amount: formatMoney(plan.remainingBalance),
      progress: share(plan.totalPaid, plan.totalAmount),
      tone: barTone(plan.calculatedStatus),
      pill: { label: statusLabel(plan.calculatedStatus), tone: statusTone(plan.calculatedStatus) },
      done: statusTone(plan.calculatedStatus) === 'success',
    })),
    ...financial.debts.map((debt) => ({
      key: `debt:${debt.id}`,
      title: cleanDescription(debt.description),
      meta: `${formatMoney(debt.totalPaid)} of ${formatMoney(debt.originalAmount)} · due ${shortDate(debt.dueDate)}`,
      amount: formatMoney(debt.remainingBalance),
      progress: share(debt.totalPaid, debt.originalAmount),
      tone: barTone(debt.calculatedStatus),
      pill: { label: statusLabel(debt.calculatedStatus), tone: statusTone(debt.calculatedStatus) },
      done: statusTone(debt.calculatedStatus) === 'success',
    })),
  ].map((row) => (row.done ? { ...row, amount: undefined } : row));
  return [...rows.filter((row) => !row.done), ...rows.filter((row) => row.done)];
}

/* ---------- Statement ---------- */

/**
 * The statement as month sections in date order (oldest first), so the PC's
 * running balance reads down to the closing balance. Rows keep the PC order.
 */
export function statementSections(statement: StatementRead, party: StatementParty = 'customer'): { month: string; data: TimelineEntry[] }[] {
  const sections: { month: string; data: TimelineEntry[] }[] = [];
  for (const entry of statement.entries) {
    const month = entry.date.slice(0, 7);
    let section = sections[sections.length - 1];
    if (!section || section.month !== month) sections.push((section = { month, data: [] }));
    section.data.push({
      id: `${entry.type}:${entry.id}`,
      date: entry.date,
      ...(() => {
        const text = statementText(entry, party);
        return {
          title: text.title,
          meta: [text.meta, entry.currency !== 'USD' ? formatMoney(entry.originalAmount, entry.currency) : null].filter(Boolean).join(' · ') || undefined,
        };
      })(),
      amount: formatMoney(entry.baseAmount.replace(/^-/, '')),
      direction: entry.balanceEffect.startsWith('-') ? 'in' : Number(entry.balanceEffect) > 0 ? 'out' : 'none',
      balance: formatMoney(entry.runningBalance),
    });
  }
  return sections;
}

/** Rows for the statement PDF (same figures as on screen, all from the PC). */
export function statementPdfRows(statement: StatementRead, party: StatementParty = 'customer') {
  return statement.entries.map((entry) => ({
    date: entry.date,
    description: (({ title, meta }) => [title, meta].filter(Boolean).join(' · '))(statementText(entry, party)),
    type: typeLabel(entry.type),
    amount: entry.originalAmount,
    currency: entry.currency,
    effect: entry.balanceEffect,
    balance: entry.runningBalance,
  }));
}
