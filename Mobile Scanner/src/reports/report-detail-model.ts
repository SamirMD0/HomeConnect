import { cellFor, type ReportColumnSpec } from '@shared/report-columns';
import { formatMoney } from '@shared/money-format';
import { isPhoneCostReport } from '@shared/report-catalog';
import { displayDate } from '../kit/dates';

/**
 * Report detail as plain data. Charts plot the PC's own per-row figures (or
 * its aging buckets) as they come: the phone never adds money up to make a
 * figure. Sorting reorders rows; totals are the PC's summary values.
 */
type Row = Record<string, unknown>;

export type BarPoint = { key: string; label: string; value: number; display: string };
export type ChartSpec =
  | { kind: 'bars'; title: string; points: BarPoint[] }
  | { kind: 'donut'; title: string; slices: BarPoint[]; others: number; othersCount: number }
  | { kind: 'aging'; title: string; points: (BarPoint & { count: number })[] };

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const nameOf = (value: unknown) =>
  value && typeof value === 'object' ? String((value as Row).name ?? (value as Row).fullName ?? '—') : String(value ?? '—');

/** Day series: one bar per row, as the PC lists the days. */
const dayBars: Record<string, { key: string; title: string }> = {
  'sales-summary': { key: 'netSales', title: 'Net sales by day' },
  'cash-flow': { key: 'netCashFlow', title: 'Net cash flow by day' },
};
/** Shares: one slice per row (largest first), the rest as one grey "Others". */
const donuts: Record<string, { party: string; key: string; title: string }> = {
  'sales-by-product': { party: 'product', key: 'netSales', title: 'Net sales by product' },
  'sales-by-customer': { party: 'customer', key: 'sales', title: 'Sales by customer' },
  'inventory-valuation': { party: 'product', key: 'stockValue', title: 'Stock value by product' },
};
const DONUT_SLICES = 5;

export function chartFor(slice: string, rows: Row[] | undefined, summary: Row | undefined): ChartSpec | null {
  if (isPhoneCostReport(slice)) return null;
  if (slice === 'customers-aging') {
    const buckets = Array.isArray(summary?.buckets) ? (summary!.buckets as Row[]) : [];
    if (!buckets.length) return null;
    return {
      kind: 'aging',
      title: 'Owed by age',
      points: buckets.map((bucket) => ({
        key: String(bucket.key),
        label: String(bucket.label ?? bucket.key).split(' / ')[0]!,
        value: num(bucket.amount),
        display: formatMoney(String(bucket.amount ?? '0')),
        count: num(bucket.count),
      })),
    };
  }
  if (!rows?.length) return null;
  const bars = dayBars[slice];
  if (bars)
    return {
      kind: 'bars',
      title: bars.title,
      points: rows
        .filter((row) => typeof row.date === 'string')
        .map((row) => ({
          key: String(row.date),
          label: displayDate(String(row.date)),
          value: num(row[bars.key]),
          display: formatMoney(String(row[bars.key] ?? '0')),
        })),
    };
  const donut = donuts[slice];
  if (donut) {
    // Order only (largest first); every printed amount is a row's own figure.
    const ranked = rows
      .map((row, index) => ({
        key: String((row[donut.party] as Row | undefined)?.id ?? index),
        label: nameOf(row[donut.party]),
        value: num(row[donut.key]),
        display: formatMoney(String(row[donut.key] ?? '0')),
      }))
      .filter((point) => point.value > 0)
      .sort((a, b) => b.value - a.value);
    if (!ranked.length) return null;
    const rest = ranked.slice(DONUT_SLICES);
    return {
      kind: 'donut',
      title: donut.title,
      slices: ranked.slice(0, DONUT_SLICES),
      // Arc size only, never printed as money.
      others: rest.reduce((sum, point) => sum + point.value, 0),
      othersCount: rest.length,
    };
  }
  return null;
}

/* ---------- Table ---------- */

/** The raw value a column sorts by (numbers as numbers, names as text). */
export function sortValue(column: ReportColumnSpec, row: Row): number | string {
  const pick = (): unknown => {
    switch (column.kind) {
      case 'nested':
        return (row[column.parent] as Row | undefined)?.[column.key];
      case 'party':
        return nameOf(row[column.key]);
      case 'product':
        return nameOf(row.product);
      case 'category':
        return nameOf(row.category);
      default:
        return 'key' in column ? row[column.key] : undefined;
    }
  };
  const value = pick();
  if (column.numeric) return num(value);
  if (value === null || value === undefined) return '';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

export type SortState = { column: number; dir: 'asc' | 'desc' } | null;

/** Tap a header: numbers start largest first, text A→Z; a second tap flips it, a third clears it. */
export function nextSort(current: SortState, column: number, numeric: boolean): SortState {
  const first = numeric ? 'desc' : 'asc';
  if (!current || current.column !== column) return { column, dir: first };
  if (current.dir === first) return { column, dir: first === 'asc' ? 'desc' : 'asc' };
  return null;
}

export function sortRows(rows: Row[], columns: ReportColumnSpec[], sort: SortState): Row[] {
  if (!sort) return rows;
  const column = columns[sort.column];
  if (!column) return rows;
  const factor = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(column, a),
      right = sortValue(column, b);
    const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
    return order * factor;
  });
}

/**
 * A pinned totals row from the PC's own summary: a column shows a total only
 * when the summary carries the same key (e.g. netSales). Null if none match.
 */
export function totalsRow(columns: ReportColumnSpec[], summary: Row | undefined): string[] | null {
  if (!summary) return null;
  let matched = false;
  const cells = columns.map((column, index) => {
    if (index === 0) return 'Total';
    if (!column.numeric || !('key' in column) || column.kind === 'nested') return '';
    const value = summary[column.key];
    if (value === undefined || value === null || typeof value === 'object') return '';
    matched = true;
    return cellFor(column, summary).text;
  });
  return matched ? cells : null;
}

export type DrillTarget = { pathname: '/(tabs)/sell/customer/[id]' | '/(tabs)/suppliers/detail/[id]' | '/(tabs)/stock/product/[id]'; id: string };

/** Where a row opens: its customer, supplier or product, when the row carries the id. */
export function drillTarget(columns: ReportColumnSpec[], row: Row): DrillTarget | null {
  for (const column of columns) {
    if (column.kind === 'product') {
      const id = (row.product as Row | undefined)?.id;
      if (typeof id === 'string' && id) return { pathname: '/(tabs)/stock/product/[id]', id };
    }
    if (column.kind === 'party' && (column.key === 'customer' || column.key === 'supplier')) {
      const id = (row[column.key] as Row | undefined)?.id;
      if (typeof id === 'string' && id)
        return { pathname: column.key === 'customer' ? '/(tabs)/sell/customer/[id]' : '/(tabs)/suppliers/detail/[id]', id };
    }
  }
  return null;
}

/* ---------- Periods ---------- */

export type PeriodPill = 'today' | 'thisWeek' | 'thisMonth' | 'custom';
export const periodPills: { value: PeriodPill; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'thisWeek', label: 'Week' },
  { value: 'thisMonth', label: 'Month' },
  { value: 'custom', label: 'Custom' },
];

/* ---------- Column order (phone only; the PC's data and columns are unchanged) ---------- */

/** Per report: identity first, then the main money or quantity columns. Unlisted columns keep their order after these. */
const columnPriority: Record<string, string[]> = {
  'customers-paid': ['Customer', 'Remaining', 'Paid', 'Total', 'Status', 'Last payment'],
  'customers-not-paid': ['Customer', 'Remaining', 'Last payment'],
  'suppliers-paid': ['Supplier', 'Paid', 'Owed now', 'New bills', 'Payments', 'Owed at start', 'Credits', 'Last payment'],
  'suppliers-not-paid': ['Supplier', 'Owed now', 'Owed at start', 'New bills', 'Credits', 'Paid', 'Last payment'],
  'products-sent-to-company': ['Product', 'Model', 'Customer', 'Company', 'Date sent', 'Status', 'Quantity', 'Days out', 'Debit note'],
  'sales-by-product': ['Product', 'Net sales', 'Units sold', 'Sales (ex VAT)', 'Returned', 'Returns', 'VAT', 'Avg price'],
  'sales-by-customer': ['Customer', 'Sales', 'Owed now', 'Owed at sale', 'Paid at sale', 'Orders', 'Share of sales', 'Last order'],
  'customers-payments': ['Customer', 'Amount', 'Date', 'Method'],
  'inventory-low-stock': ['Product', 'On hand', 'Suggested order', 'Reorder level', 'Status', 'Sold in period', 'Estimated cost'],
  'inventory-valuation': ['Product', 'Stock value (cost)', 'On hand', 'Retail value', 'Unit cost', 'Unit price'],
  'customers-aging': ['Customer', 'Remaining', 'Days unpaid', 'Age', 'Original', 'Paid', 'Status', 'Created', 'Last payment'],
};
/** Reference columns read last (looked up, not compared). */
const REFERENCE = new Set(['Phone', 'SKU', 'Reference', 'Receipt', 'Currency', 'Category (current catalogue)']);

export function orderColumns(slice: string, columns: ReportColumnSpec[]): ReportColumnSpec[] {
  const priority = columnPriority[slice] ?? [];
  const rank = (column: ReportColumnSpec, index: number) => {
    const listed = priority.indexOf(column.label);
    if (listed >= 0) return listed;
    if (REFERENCE.has(column.label)) return 10_000 + index;
    // Identity (a party or the product) leads when the report has no list.
    if (column.kind === 'party' || column.kind === 'product') return -1;
    return 1_000 + index;
  };
  return columns
    .map((column, index) => ({ column, rank: rank(column, index) }))
    .sort((a, b) => a.rank - b.rank)
    .map((item) => item.column);
}

/* ---------- Row count nouns ---------- */

const nouns: Record<string, [string, string]> = {
  'sales-summary': ['day', 'days'],
  'cash-flow': ['day', 'days'],
  'sales-by-product': ['product', 'products'],
  profit: ['product', 'products'],
  'inventory-valuation': ['product', 'products'],
  'inventory-low-stock': ['product', 'products'],
  'sales-by-customer': ['customer', 'customers'],
  'customers-not-paid': ['customer', 'customers'],
  'customers-paid': ['customer', 'customers'],
  'customers-debts': ['customer', 'customers'],
  'customers-new': ['customer', 'customers'],
  'customers-financial-integrity': ['customer', 'customers'],
  'monthly-debts': ['customer', 'customers'],
  'customers-payments': ['payment', 'payments'],
  'customers-aging': ['debt', 'debts'],
  'suppliers-paid': ['supplier', 'suppliers'],
  'suppliers-not-paid': ['supplier', 'suppliers'],
  'products-sent-to-company': ['repair', 'repairs'],
  'suppliers-financial-integrity': ['supplier', 'suppliers'],
  'suppliers-aging': ['bill', 'bills'],
  'suppliers-debts': ['entry', 'entries'],
  'suppliers-receiving': ['receiving', 'receivings'],
  'products-bought': ['line', 'lines'],
  'products-cost-changes': ['change', 'changes'],
  'sales-orders': ['order', 'orders'],
  'sales-unpaid': ['order', 'orders'],
  'inventory-movements': ['movement', 'movements'],
  'inventory-reconciliation': ['line', 'lines'],
  'monthly-activity': ['entry', 'entries'],
};

/** "38 customers", "1 product"; undefined when the report has no fitting noun. */
export function countLabel(slice: string, count: number): string | undefined {
  const noun = nouns[slice];
  return noun ? `${count} ${count === 1 ? noun[0] : noun[1]}` : undefined;
}
