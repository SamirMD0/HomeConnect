/**
 * What Home shows, as plain data (no React Native), so it can be tested.
 * Every amount is the PC's own figure, formatted; nothing is added up here.
 */
import { formatMoney } from '@shared/money-format';
import { hiddenDashboardValue } from '../lookup/dashboard-privacy';

export type AttentionKey = 'late' | 'stock' | 'bills' | 'waiting';
export type AttentionItem = {
  key: AttentionKey;
  tone: 'danger' | 'warning' | 'brand';
  title: string;
  meta?: string;
  value?: string;
  /** expo-router href of the filtered list it opens. */
  href: string;
  state?: 'loading' | 'error';
};

type Load<T> = { data?: T; isLoading?: boolean; isError?: boolean };

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * "Needs attention": late customers, low or out stock, unsent bill photos
 * (shop Wi-Fi) or actions waiting for the PC (cloud). Rows with nothing to
 * flag are left out; a failed load stays visible so it can be retried.
 */
export function buildAttention(input: {
  hidden: boolean;
  /** Receivables summary (needs `sell`). */
  receivables?: Load<{ customersOverdue: number; totalOverdue: string }>;
  /** Low-stock report summary (admins only: reports are admin-only). */
  lowStock?: Load<{ count?: unknown; outOfStock?: unknown; cloudMissing?: boolean }>;
  /** Unsent bill photos on this phone (shop Wi-Fi mode). */
  unsentBills?: number;
  /** Phone actions the PC has not applied yet (cloud mode). */
  waiting?: number;
  /** Of those, the ones the PC refused or could not apply. */
  failed?: number;
  /** Cloud copy: the Stock list cannot filter by status there, so open the report. */
  cloud?: boolean;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const money = (value: string) => (input.hidden ? hiddenDashboardValue : formatMoney(value));
  const { receivables, lowStock } = input;
  const stockLink = input.cloud ? stockReportHref : stockHref;
  if (receivables) {
    if (receivables.isError)
      items.push({ key: 'late', tone: 'danger', title: 'Late customers', href: lateHref, state: 'error' });
    else if (!receivables.data)
      items.push({ key: 'late', tone: 'danger', title: 'Late customers', href: lateHref, state: 'loading' });
    else if (receivables.data.customersOverdue > 0)
      items.push({
        key: 'late',
        tone: 'danger',
        title: 'Late customers',
        meta: plural(receivables.data.customersOverdue, 'customer'),
        value: money(receivables.data.totalOverdue),
        href: lateHref,
      });
  }
  if (lowStock) {
    const count = toCount(lowStock.data?.count),
      out = toCount(lowStock.data?.outOfStock);
    if (lowStock.isError)
      items.push({ key: 'stock', tone: 'warning', title: 'Low stock', href: stockLink, state: 'error' });
    else if (!lowStock.data && lowStock.isLoading)
      items.push({ key: 'stock', tone: 'warning', title: 'Low stock', href: stockLink, state: 'loading' });
    else if (lowStock.data?.cloudMissing)
      // Cloud mode before the PC has sent its first stock snapshot: say so.
      items.push({ key: 'stock', tone: 'warning', title: 'Low stock', meta: 'Not synced yet', href: stockLink });
    else if (count > 0 || out > 0)
      items.push({
        key: 'stock',
        tone: out > 0 ? 'danger' : 'warning',
        title: 'Low stock',
        // The PC's count already includes the out-of-stock products.
        meta: out > 0 ? `${count} to reorder · ${out} out` : `${count} to reorder`,
        href: stockLink,
      });
  }
  if (input.unsentBills)
    items.push({
      key: 'bills',
      tone: 'warning',
      title: 'Unsent bill photos',
      meta: 'Send when back online',
      value: String(input.unsentBills),
      href: billsHref,
    });
  if (input.waiting)
    items.push({
      key: 'waiting',
      tone: 'brand',
      title: 'Sent to the PC',
      meta: input.failed ? `${input.failed} failed – tap to see why` : plural(input.waiting, 'action'),
      value: String(input.waiting),
      href: billsHref,
    });
  return items;
}

/** Periods whose dates aren't obvious from their name, so Home prints the range. */
export const showsRange = (period: string) => period === 'custom' || period === 'quarter' || period === 'year';

export const lateHref = '/(tabs)/sell/receivables?standing=overdue';
/** The Stock hub filtered to Low (the PC filters the list by stock status). */
export const stockHref = '/(tabs)/stock?stock=LOW_STOCK';
export const stockReportHref = '/(tabs)/more/report/low-stock';
export const billsHref = '/(tabs)/suppliers/pending-bills';

function toCount(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

/** Dashboard figure keys, labels and where a tap goes. `outstandingDebt` is the hero. */
export const numberMeta: Record<string, { label: string; tone?: 'success' | 'warning' | 'danger'; href?: string }> = {
  collectedToday: { label: 'Collected', tone: 'success' },
  customersPaidToday: { label: 'Paid us' },
  newDebtsToday: { label: 'New debts', tone: 'warning' },
  owedToSuppliers: { label: 'We owe', href: '/(tabs)/suppliers' },
  openServiceJobs: { label: 'Open jobs' },
  readyForPickup: { label: 'For pickup' },
  activeProducts: { label: 'Products', href: '/(tabs)/stock' },
};

export type NumberTile = { key: string; label: string; value: string; tone?: 'success' | 'warning' | 'danger'; href?: string };

/** The period's dashboard figures as KPI tiles, in rows of three (never a lone tile). */
/** Repairs live on cloud-paired phones: there the job counts open the repairs list. */
export const repairHrefs: Record<string, string> = {
  openServiceJobs: '/(tabs)/home/repairs',
  readyForPickup: '/(tabs)/home/repairs?filter=ready',
};

export function numberRows(
  kpis: { key: string; value: string | number; valueKind: 'money' | 'count' }[],
  hidden: boolean,
  cloud = false
): NumberTile[][] {
  const tiles = kpis
    .filter((kpi) => kpi.key !== 'outstandingDebt')
    .map((kpi) => {
      const meta = numberMeta[kpi.key] ?? { label: kpi.key };
      const formatted = kpi.valueKind === 'money' ? formatMoney(String(kpi.value)) : String(kpi.value);
      return {
        key: kpi.key,
        label: meta.label,
        tone: meta.tone,
        href: meta.href ?? (cloud ? repairHrefs[kpi.key] : undefined),
        // Same as before the redesign: the eye hides every dashboard figure.
        value: hidden ? hiddenDashboardValue : formatted,
      };
    });
  const rows: NumberTile[][] = [];
  for (let index = 0; index < tiles.length; index += 3) rows.push(tiles.slice(index, index + 3));
  // No lone tile on the last row: 3+1 becomes 2+2.
  const last = rows[rows.length - 1];
  if (rows.length > 1 && last?.length === 1) last.unshift(rows[rows.length - 2]!.pop()!);
  return rows;
}

/**
 * Share of the total that is overdue, for the hero bar width only (0..1).
 * The bar shows proportion; the only amounts printed are the PC's.
 */
export function overdueShare(totalOutstanding: string, totalOverdue: string) {
  const total = Number(totalOutstanding),
    overdue = Number(totalOverdue);
  if (!Number.isFinite(total) || !Number.isFinite(overdue) || total <= 0) return 0;
  return Math.max(0, Math.min(1, overdue / total));
}
