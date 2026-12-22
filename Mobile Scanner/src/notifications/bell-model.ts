import type { KitTone } from '../kit/tone';

/** Mirrors the PC's notification kinds (backend/src/features/notifications). */
export type NotificationKind =
  | 'ACTION_APPLIED' | 'ACTION_REFUSED' | 'ACTION_FAILED'
  | 'RETURN_APPROVED' | 'RETURN_REJECTED'
  | 'TRANSFER_RECEIVED' | 'TRANSFER_CANCELLED'
  | 'PAYMENT_RECORDED'
  | 'HANDOVER_WAITING' | 'HANDOVER_CONFIRMED' | 'HANDOVER_REJECTED'
  | 'PRINT_DONE' | 'PRINT_DISMISSED'
  | 'STOCK_MISSING_REPORTED' | 'STOCK_EXCEPTION_UPDATED'
  | 'REPAIR_CREATED' | 'CUSTOMER_CREATED';

export interface BellNotification {
  id: string;
  kind: NotificationKind | string;
  title: string;
  body: string | null;
  amount: string | null;
  currency: string | null;
  branchId?: string | null;
  entityType: string | null;
  entityId: string | null;
  /** The desktop route; the phone maps it (phoneHref). */
  route: string | null;
  createdAt: string;
  readAt: string | null;
}

export type ActivityKind = 'service' | 'customer_payment' | 'customer_debt' | 'supplier_payment' | 'supplier_debt';
export type ActivityFilter = 'all' | ActivityKind;
export interface ActivityRow {
  id: string;
  kind: ActivityKind | 'other';
  title: string;
  amount: string | null;
  currency: string | null;
  actor: string;
  occurredAt: string;
  route: string | null;
}

export const ACTIVITY_FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'service', label: 'Service jobs' },
  { value: 'customer_payment', label: 'Receipts' },
  { value: 'customer_debt', label: 'Customer debts' },
  { value: 'supplier_payment', label: 'Supplier payments' },
  { value: 'supplier_debt', label: 'Supplier debts' },
];

const KIND_TONE: Record<string, KitTone> = {
  ACTION_APPLIED: 'success', ACTION_REFUSED: 'danger', ACTION_FAILED: 'danger',
  RETURN_APPROVED: 'success', RETURN_REJECTED: 'danger',
  TRANSFER_RECEIVED: 'success', TRANSFER_CANCELLED: 'warning',
  PAYMENT_RECORDED: 'success',
  HANDOVER_WAITING: 'warning', HANDOVER_CONFIRMED: 'success', HANDOVER_REJECTED: 'danger',
  PRINT_DONE: 'success', PRINT_DISMISSED: 'neutral',
  STOCK_MISSING_REPORTED: 'danger', STOCK_EXCEPTION_UPDATED: 'brand',
  REPAIR_CREATED: 'brand', CUSTOMER_CREATED: 'brand',
};
export const notificationTone = (kind: string): KitTone => KIND_TONE[kind] ?? 'brand';

/** Green only for money coming in or work done; supplier money out stays neutral. */
export const activityTone = (kind: string): KitTone =>
  kind === 'customer_payment' ? 'success' : kind === 'service' ? 'brand' : kind === 'customer_debt' || kind === 'supplier_debt' ? 'warning' : 'neutral';

/** Read on this phone (cloud), on top of what the PC already knows was read. */
export interface LocalReads { ids: string[]; allBefore: string | null }
export const NO_READS: LocalReads = { ids: [], allBefore: null };
/** A phone remembers at most this many single reads; "Mark all read" covers the rest. */
export const MAX_LOCAL_READS = 300;

export function isRead(item: BellNotification, reads: LocalReads) {
  return Boolean(item.readAt) || reads.ids.includes(item.id) || (reads.allBefore !== null && item.createdAt <= reads.allBefore);
}

export function withReads(items: BellNotification[], reads: LocalReads) {
  return items.map((item) => (isRead(item, reads) && !item.readAt ? { ...item, readAt: reads.allBefore ?? item.createdAt } : item));
}

export const unreadCount = (items: BellNotification[], reads: LocalReads = NO_READS) =>
  items.filter((item) => !isRead(item, reads)).length;

export function addRead(reads: LocalReads, id: string): LocalReads {
  if (reads.ids.includes(id)) return reads;
  return { ...reads, ids: [id, ...reads.ids].slice(0, MAX_LOCAL_READS) };
}

export function readAll(items: BellNotification[], now: string): LocalReads {
  const newest = items.reduce((max, item) => (item.createdAt > max ? item.createdAt : max), now);
  return { ids: [], allBefore: newest };
}

export function parseReads(value: string | null): LocalReads {
  if (!value) return NO_READS;
  try {
    const parsed = JSON.parse(value) as Partial<LocalReads>;
    return {
      ids: Array.isArray(parsed.ids) ? parsed.ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_LOCAL_READS) : [],
      allBefore: typeof parsed.allBefore === 'string' ? parsed.allBefore : null,
    };
  } catch {
    return NO_READS;
  }
}

/** Newest first; a 14-day window (the PC deletes older ones from the phone too). */
export function sortNotifications(items: BellNotification[], now = Date.now()) {
  const cutoff = new Date(now - 14 * 86400000).toISOString();
  return items.filter((item) => item.createdAt >= cutoff).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Every branch's feed on this phone, merged newest first, then filtered. */
export function mergeActivity(feeds: { items?: ActivityRow[] }[], filter: ActivityFilter, limit = 40): ActivityRow[] {
  const seen = new Set<string>();
  const rows: ActivityRow[] = [];
  for (const feed of feeds) for (const row of feed.items ?? []) {
    if (seen.has(row.id) || row.kind === 'other') continue;
    seen.add(row.id);
    if (filter === 'all' || row.kind === filter) rows.push(row);
  }
  return rows.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id)).slice(0, limit);
}

/**
 * Where a row opens on the phone, from the desktop route the PC wrote. Unknown
 * routes open nothing rather than a wrong screen.
 */
export function phoneHref(route: string | null, kind?: string, entityType?: string | null, entityId?: string | null): string | null {
  // A phone action opens the phone's own sent list, unless the PC named a record
  // (a customer payment names its customer, so it opens that customer).
  // A refused or failed action opens the record it names, else the sent list, where it can be retried:
  // a module's list page is not where its retry lives.
  if (entityType === 'phone_action') return routeHref(route, kind === 'ACTION_REFUSED' || kind === 'ACTION_FAILED') ?? '/(tabs)/suppliers/pending-bills';
  if (kind === 'HANDOVER_WAITING') return '/(tabs)/home/handovers-waiting';
  if (kind === 'HANDOVER_CONFIRMED' || kind === 'HANDOVER_REJECTED') return '/(tabs)/home/my-cash';
  if ((kind === 'RETURN_APPROVED' || kind === 'RETURN_REJECTED') && entityId) return `/(tabs)/home/return/${entityId}?kind=request`;
  if (entityType === 'stock_exception' && entityId) return `/(tabs)/stock/exception/${entityId}`;
  return routeHref(route);
}

/** The phone screen for a desktop route; null for routes the phone has no screen for. `recordsOnly` leaves out list pages. */
function routeHref(route: string | null, recordsOnly = false): string | null {
  if (!route) return null;
  const path = route.split('?')[0]!;
  const product = /^\/products$/.test(path) ? /[?&]product=([^&]+)/.exec(route)?.[1] : null;
  if (product) return `/(tabs)/stock/product/${product}`;
  if (path === '/inventory/stock-exceptions') {
    const entry = /[?&]entry=([^&]+)/.exec(route)?.[1];
    return entry ? `/(tabs)/stock/exception/${entry}` : '/(tabs)/stock/exceptions';
  }
  const match = (pattern: RegExp) => pattern.exec(path)?.[1];
  const customer = match(/^\/customers\/([^/]+)$/);
  if (customer) return `/(tabs)/sell/customer/${customer}`;
  const supplier = match(/^\/suppliers\/([^/]+)$/);
  if (supplier) return `/(tabs)/suppliers/detail/${supplier}`;
  const job = match(/^\/service\/([^/]+)$/);
  if (job) return `/(tabs)/home/repair/${job}`;
  const transfer = match(/^\/inventory\/transfers\/([^/]+)$/);
  if (transfer) return `/(tabs)/stock/transfer/${transfer}`;
  const order = match(/^\/sales-orders\/([^/]+)$/);
  if (order) return `/(tabs)/sell/order/${order}`;
  const salesReturn = match(/^\/sales-returns\/([^/]+)$/);
  if (salesReturn) return `/(tabs)/home/return/${salesReturn}`;
  if (recordsOnly) return null;
  if (path === '/print-requests') return '/(tabs)/home/print-requests';
  if (path === '/treasury/cheques') return '/(tabs)/home/cheques';
  if (path === '/sales-returns') return '/(tabs)/home/returns';
  if (path === '/treasury/expenses') return '/(tabs)/home/my-cash';
  if (path === '/treasury') return /[?&]tab=handovers/.test(route) ? '/(tabs)/home/handovers-waiting' : '/(tabs)/home/my-cash';
  return null;
}

export function timeAgo(value: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(value)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
