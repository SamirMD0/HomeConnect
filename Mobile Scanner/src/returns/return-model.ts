import { normalizeScanCode } from '@shared/scan-code';
import type { KitTone } from '../kit/tone';

/**
 * Returns and approvals (M5) on the phone, as plain data so it can be tested.
 * Every rule (the return window, the accountant limits, who may post or only
 * request, the refund box, stock re-entry, reversal) stays on the shop PC. The
 * phone shapes a request and shows what the PC sent, including its reasons.
 */
export type ReturnCondition = 'SELLABLE' | 'DAMAGED' | 'QUARANTINE';
export type RefundMethod = 'NONE' | 'CASH_OUT' | 'STORE_CREDIT';
export type ReviewStatus = 'NOT_REQUIRED' | 'PENDING_REVIEW' | 'REVIEWED';

export const CONDITIONS: { value: ReturnCondition; label: string }[] = [
  { value: 'SELLABLE', label: 'Good, resellable' }, { value: 'DAMAGED', label: 'Damaged' }, { value: 'QUARANTINE', label: 'Check first' },
];
export const REFUND_METHODS: { value: RefundMethod; label: string; hint: string }[] = [
  { value: 'CASH_OUT', label: 'Cash back', hint: 'Paid out of my cash box' },
  { value: 'STORE_CREDIT', label: 'Store credit', hint: 'Added to the customer\'s account' },
  { value: 'NONE', label: 'No refund', hint: 'Taken off what the customer still owes' },
];
export const conditionLabel = (value: string) => CONDITIONS.find((item) => item.value === value)?.label ?? value;
export const refundLabel = (value: string) => REFUND_METHODS.find((item) => item.value === value)?.label ?? value;

/** A `sales_return` record: a posted return, as the PC's return document shows it. No cost is in it. */
export interface ReturnLine {
  id: string; salesOrderItemId: string; productId: string | null; name: string; model: string | null; barcode: string | null; sku: string | null;
  quantity: number; soldQuantity: number; stockDisposition: ReturnCondition; conditionNote: string | null; totalIncVat: string;
}
export interface ReturnRecord {
  id: string; branchId: string; returnNumber: string; status: 'POSTED' | 'REVERSED' | 'REVERSAL';
  salesOrder: { id: string; orderNumber: string }; customer: { id: string; name: string; phone: string } | null;
  returnDate: string; processedAt: string; processedByName: string; processedByRole: string | null;
  reason: string; currency: string; totalIncVat: string; refundMethod: RefundMethod; refundableAmount: string; receivableReliefAmount: string;
  cashRefund: { amount: string; currency: string } | null; storeCredit: { amount: string; currency: string } | null;
  deliveryReturned: boolean; reviewStatus: ReviewStatus; reviewedByName: string | null; reviewedAt: string | null;
  windowOverride: boolean; windowOverrideReason: string | null;
  reversal: { id: string; returnNumber: string } | null; reversesReturn: { id: string; returnNumber: string } | null;
  lines: ReturnLine[];
}
/** A `sales_return_request` (mine) or `sales_return_request_all` (admin) record: a return waiting for, or decided by, an admin. */
export interface ReturnRequestRecord {
  id: string; branchId: string; requestedById: string; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  salesOrder: { id: string; orderNumber: string }; customer: { id: string; name: string; phone: string } | null;
  lines: { productName: string; quantity: number; stockDisposition: ReturnCondition; conditionNote: string | null; warehouseId?: string }[];
  refundMethod: RefundMethod | null; reason: string; approvalReasons: string[]; approvalMessages: string[]; windowExpired: boolean;
  currency: string; totalIncVat: string; requestedByName: string; requestedByRole: string; requestedAt: string;
  decidedByName: string | null; decidedAt: string | null; decisionReason: string | null;
  salesReturn: { id: string; returnNumber: string } | null;
}
export interface ShortageFigure { id: string; userName: string | null; branchName: string | null; currency: string; amount: string; source: string; reason: string; createdAt: string }
export interface ApprovalsFigure { returns: { pendingRequests: number; awaitingReview: number; total: number }; shortages: ShortageFigure[] }

/** The order record the phone already holds: only the fields a return needs. */
export interface ReturnableItem {
  id: string; productNameSnapshot: string; skuSnapshot?: string | null; quantity: number; unitPrice?: string; lineTotalIncVat?: string;
  returnedQuantity?: number; remainingReturnableQuantity?: number;
  product?: { id: string; name: string; model?: string | null; sku?: string | null; barcode?: string | null } | null;
}
export interface ReturnableOrder {
  id: string; branchId?: string; orderNumber: string; fulfillmentStatus: string; currency: string; customer?: { id: string; name: string } | null; items: ReturnableItem[];
}

/** How many of a line can still come back: the PC's own count. */
export function remaining(item: ReturnableItem) {
  if (typeof item.remainingReturnableQuantity === 'number') return Math.max(0, item.remainingReturnableQuantity);
  return Math.max(0, item.quantity - (item.returnedQuantity ?? 0));
}
/** The phone offers a return while the PC says something can still come back; the PC decides when it is asked. */
export const canStartReturn = (order: Pick<ReturnableOrder, 'fulfillmentStatus' | 'items'>) =>
  ['DELIVERED', 'PARTIALLY_RETURNED'].includes(order.fulfillmentStatus) && order.items.some((item) => remaining(item) > 0);

/** `warehouseId` is where a sellable unit is put; absent is the shop floor. */
export interface Pick1 { quantity: number; condition: ReturnCondition; note: string; warehouseId?: string }
export type Picks = Record<string, Pick1>;

/** A scanned barcode or SKU adds one unit of the matching line, up to what can still be returned. */
export function pickScan(order: ReturnableOrder, picks: Picks, code: string): { picks: Picks; message?: string } {
  const normalized = normalizeScanCode(code);
  const wanted = (normalized.ok ? normalized.code : code.trim()).toLowerCase();
  const matches = order.items.filter((item) => [item.product?.barcode, item.product?.sku, item.skuSnapshot].some((value) => value && value.toLowerCase() === wanted));
  if (!matches.length) return { picks, message: 'Not on this sale' };
  const line = matches.find((item) => (picks[item.id]?.quantity ?? 0) < remaining(item));
  if (!line) return { picks, message: `${matches[0]!.productNameSnapshot}: nothing more can be returned` };
  const current = picks[line.id];
  return { picks: { ...picks, [line.id]: { ...current, quantity: (current?.quantity ?? 0) + 1, condition: current?.condition ?? 'SELLABLE', note: current?.note ?? '' } } };
}
export function setQuantity(order: ReturnableOrder, picks: Picks, itemId: string, quantity: number): Picks {
  const item = order.items.find((row) => row.id === itemId);
  const limit = item ? remaining(item) : 0;
  const next = Math.max(0, Math.min(limit, Math.floor(quantity)));
  if (next === 0) {
    const { [itemId]: _gone, ...rest } = picks;
    return rest;
  }
  return { ...picks, [itemId]: { ...picks[itemId], quantity: next, condition: picks[itemId]?.condition ?? 'SELLABLE', note: picks[itemId]?.note ?? '' } };
}
export const setCondition = (picks: Picks, itemId: string, condition: ReturnCondition): Picks =>
  picks[itemId] ? { ...picks, [itemId]: { ...picks[itemId]!, condition } } : picks;
export const setPlace = (picks: Picks, itemId: string, warehouseId: string): Picks =>
  picks[itemId] ? { ...picks, [itemId]: { ...picks[itemId]!, warehouseId: warehouseId || undefined } } : picks;
export const setNote = (picks: Picks, itemId: string, note: string): Picks =>
  picks[itemId] ? { ...picks, [itemId]: { ...picks[itemId]!, note } } : picks;
export const pickedUnits = (picks: Picks) => Object.values(picks).reduce((sum, pick) => sum + pick.quantity, 0);

export interface CreateReturnPayload {
  salesOrderId: string; refundMethod: RefundMethod; reason: string;
  items: { salesOrderItemId: string; quantity: number; stockDisposition: ReturnCondition; conditionNote?: string; warehouseId?: string }[];
}
export function createReturnPayload(input: { order: ReturnableOrder; picks: Picks; refundMethod: RefundMethod | null; reason: string }): CreateReturnPayload {
  const items = input.order.items.flatMap((item) => {
    const pick = input.picks[item.id];
    if (!pick) return [];
    if (!Number.isInteger(pick.quantity) || pick.quantity < 1 || pick.quantity > remaining(item))
      throw new Error(`${item.productNameSnapshot}: choose 1 to ${remaining(item)}.`);
    const note = pick.note.trim();
    return [{ salesOrderItemId: item.id, quantity: pick.quantity, stockDisposition: pick.condition, ...(note ? { conditionNote: note } : {}),
      // Damaged goods are not put anywhere: only a sellable unit names a warehouse.
      ...(pick.condition === 'SELLABLE' && pick.warehouseId ? { warehouseId: pick.warehouseId } : {}) }];
  });
  if (!items.length) throw new Error('Choose what is coming back.');
  if (!input.refundMethod) throw new Error('Choose how the customer is paid back.');
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error('Say why it is coming back (at least 5 letters).');
  return { salesOrderId: input.order.id, items, refundMethod: input.refundMethod, reason };
}

/** Where an approval would put a line's goods, when a warehouse was asked for; '' otherwise. */
export function askedPlace(line: ReturnRequestRecord['lines'][number], warehouses: { id: string; name: string; isActive: boolean }[] | null) {
  if (!line.warehouseId || line.stockDisposition !== 'SELLABLE') return '';
  const found = warehouses?.find((row) => row.id === line.warehouseId);
  if (!found) return 'To a warehouse (its name is not on this phone yet)';
  return found.isActive ? `To ${found.name}` : `${found.name} is switched off: goes to the shop floor`;
}

export type ReviewPayload =
  | { decision: 'approve'; requestId: string; reason?: string; windowOverrideReason?: string }
  | { decision: 'reject'; requestId: string; reason: string }
  | { decision: 'reviewed'; salesReturnId: string };
export function approvePayload(request: Pick<ReturnRequestRecord, 'id'>, reason: string, windowOverrideReason: string): ReviewPayload {
  const note = reason.trim(), override = windowOverrideReason.trim();
  if (note && note.length < 5) throw new Error('A note needs at least 5 letters.');
  if (override && override.length < 5) throw new Error('The window reason needs at least 5 letters.');
  return { decision: 'approve', requestId: request.id, ...(note ? { reason: note } : {}), ...(override ? { windowOverrideReason: override } : {}) };
}
export function rejectReturnPayload(request: Pick<ReturnRequestRecord, 'id'>, reason: string): ReviewPayload {
  const text = reason.trim();
  if (text.length < 5) throw new Error('Say why it is rejected (at least 5 letters).');
  return { decision: 'reject', requestId: request.id, reason: text };
}
export const reviewedPayload = (salesReturnId: string): ReviewPayload => ({ decision: 'reviewed', salesReturnId });

export interface ReversePayload { salesReturnId: string; reason: string; cashRefundRecovered?: boolean; cashRefundNote?: string }
export function reversePayload(record: ReturnRecord, input: { reason: string; recovered: boolean | null; note: string }): ReversePayload {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error('Say why it is reversed (at least 5 letters).');
  if (!record.cashRefund) return { salesReturnId: record.id, reason };
  if (input.recovered === null) throw new Error('Cash was paid back. Say whether it was recovered.');
  if (input.recovered) return { salesReturnId: record.id, reason, cashRefundRecovered: true };
  const note = input.note.trim();
  if (note.length < 5) throw new Error('Say who holds the cash (at least 5 letters).');
  return { salesReturnId: record.id, reason, cashRefundRecovered: false, cashRefundNote: note };
}
/** Whether this return can still be reversed: not a reversal, not already reversed. The PC decides when asked. */
export const canReverse = (record: ReturnRecord) => record.status === 'POSTED' && !record.reversal;

export { returnAnswer, returnAnswerText, type ReturnAnswer } from './return-answer';

/** The real PC role comes from the user's own `my_cash` figure; pairing only says ADMIN or EMPLOYEE. */
export const mayApprove = (pairingRole: string | undefined, pcRole: string | null | undefined) => pairingRole === 'ADMIN' || pcRole === 'ADMIN';

export type ListKind = 'return' | 'request';
export interface ListItem {
  kind: ListKind; id: string; key: string; number: string; orderNumber: string; customerName: string; amount: string; currency: string; at: string;
  label: string; tone: KitTone; filter: Exclude<ReturnFilter, 'all'>; meta: string;
}
export type ReturnFilter = 'waiting' | 'posted' | 'rejected' | 'reversed' | 'all';
export const RETURN_FILTERS: { value: ReturnFilter; label: string }[] = [
  { value: 'waiting', label: 'Waiting' }, { value: 'posted', label: 'Posted' }, { value: 'rejected', label: 'Rejected' },
  { value: 'reversed', label: 'Reversed' }, { value: 'all', label: 'All' },
];

function returnItem(record: ReturnRecord): ListItem {
  const waiting = record.reviewStatus === 'PENDING_REVIEW' && record.status === 'POSTED';
  const filter = record.status === 'POSTED' ? (waiting ? 'waiting' : 'posted') : 'reversed';
  const status = record.status === 'REVERSED' ? { label: 'Reversed', tone: 'neutral' as const } : record.status === 'REVERSAL' ? { label: 'Reversal', tone: 'neutral' as const }
    : waiting ? { label: 'To review', tone: 'warning' as const } : { label: 'Posted', tone: 'success' as const };
  return { kind: 'return', id: record.id, key: `return:${record.id}`, number: record.returnNumber, orderNumber: record.salesOrder.orderNumber,
    customerName: record.customer?.name ?? 'Walk-in customer', amount: record.totalIncVat, currency: record.currency, at: record.processedAt,
    label: status.label, tone: status.tone, filter, meta: [record.returnNumber, `by ${record.processedByName}`].join(' · ') };
}
function requestItem(request: ReturnRequestRecord): ListItem {
  const status = request.status === 'PENDING' ? { label: 'Needs approval', tone: 'warning' as const, filter: 'waiting' as const }
    : request.status === 'APPROVED' ? { label: 'Approved', tone: 'success' as const, filter: 'posted' as const }
      : { label: 'Rejected', tone: 'danger' as const, filter: 'rejected' as const };
  return { kind: 'request', id: request.id, key: `request:${request.id}`, number: request.salesOrder.orderNumber, orderNumber: request.salesOrder.orderNumber,
    customerName: request.customer?.name ?? 'Walk-in customer', amount: request.totalIncVat, currency: request.currency, at: request.requestedAt,
    label: status.label, tone: status.tone, filter: status.filter, meta: [request.salesOrder.orderNumber, `by ${request.requestedByName}`].join(' · ') };
}

/**
 * One list of returns and requests, newest first. A request the PC has since
 * posted shows as the return, not twice; the same request seen as mine and as
 * every-request (an admin's own) shows once.
 */
export function returnList(returns: ReturnRecord[], requests: ReturnRequestRecord[]): ListItem[] {
  const posted = new Set(returns.map((record) => record.id));
  const seen = new Set<string>();
  const fromRequests = requests.filter((request) => {
    if (seen.has(request.id)) return false;
    seen.add(request.id);
    return !(request.salesReturn && posted.has(request.salesReturn.id));
  }).map(requestItem);
  return [...returns.map(returnItem), ...fromRequests].sort((a, b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key));
}
export const filterList = (items: ListItem[], filter: ReturnFilter) => (filter === 'all' ? items : items.filter((item) => item.filter === filter));
export const filterCounts = (items: ListItem[]) =>
  Object.fromEntries(RETURN_FILTERS.map(({ value }) => [value, filterList(items, value).length])) as Record<ReturnFilter, number>;

/** What an admin has to decide: late requests, accountant returns to review. Counted from the phone's own copy. */
export function approvalsInbox(requests: ReturnRequestRecord[], returns: ReturnRecord[]) {
  const pending = requests.filter((request) => request.status === 'PENDING').sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  const review = returns.filter((record) => record.status === 'POSTED' && record.reviewStatus === 'PENDING_REVIEW').sort((a, b) => a.processedAt.localeCompare(b.processedAt));
  return { pending, review };
}
/** The home badge: late returns, returns to review, handovers waiting. Shortages are read-only and not counted. */
export const approvalsBadge = (inbox: ReturnType<typeof approvalsInbox>, handovers: number) => inbox.pending.length + inbox.review.length + handovers;
