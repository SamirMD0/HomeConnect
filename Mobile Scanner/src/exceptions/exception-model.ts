import type { KitTone } from '../kit/tone';

/**
 * A `stock_exception` record as the shop PC sends it (M9): units out of
 * sellable stock with a reason. No cost or value is in it.
 */
export type ExceptionKind = 'MISSING' | 'NOT_SELLABLE';
export type ExceptionStatus = 'OPEN' | 'CLOSED' | 'WAITING_REPAIR' | 'SENT_TO_SUPPLIER' | 'BACK_TO_STOCK' | 'WRITTEN_OFF';
export interface ExceptionEvent { id: string; action: 'REPORTED' | 'STATUS' | 'CLOSED'; status: string; statusLabel: string; note: string | null; byName: string; at: string }
export interface ExceptionRecord {
  id: string; branchId: string; branchName: string;
  kind: ExceptionKind; kindLabel: string; status: ExceptionStatus; statusLabel: string; open: boolean;
  productId: string; name: string; model: string | null; sku: string; barcode: string | null;
  quantity: number; heldQuantity: number; source: 'REPORT' | 'IMPORT'; reason: string; notes: string | null;
  reportedAt: string; reportedById: string; reportedByName: string;
  closeReason: 'FOUND' | 'SALE' | 'LOST' | null; closeReasonLabel: string | null; closeNote: string | null;
  closedAt: string | null; closedByName: string | null; salesOrderNumber: string | null;
  ageDays: number; overdue: boolean;
  events: ExceptionEvent[];
}

export const KIND_LABEL: Record<ExceptionKind, string> = { MISSING: 'Missing – to check', NOT_SELLABLE: 'Not sellable' };
const STATUS_LABEL: Record<ExceptionStatus, string> = {
  OPEN: 'Open', CLOSED: 'Closed', WAITING_REPAIR: 'Waiting for repair', SENT_TO_SUPPLIER: 'Sent to supplier',
  BACK_TO_STOCK: 'Back to stock', WRITTEN_OFF: 'Written off',
};
/** Red is Missing; green is done (found, back in stock). */
export function exceptionPill(row: Pick<ExceptionRecord, 'kind' | 'status' | 'open' | 'closeReason'>): { label: string; tone: KitTone } {
  if (row.kind === 'MISSING') {
    if (row.open) return { label: 'Missing', tone: 'danger' };
    return { label: row.closeReason === 'FOUND' ? 'Found' : row.closeReason === 'SALE' ? 'Was a sale' : row.closeReason === 'LOST' ? 'Lost' : 'Closed',
      tone: row.closeReason === 'LOST' ? 'neutral' : 'success' };
  }
  return { label: STATUS_LABEL[row.status] ?? row.status, tone: row.status === 'BACK_TO_STOCK' ? 'success' : row.status === 'WRITTEN_OFF' ? 'neutral' : 'warning' };
}

export type ExceptionFilter = 'open' | 'closed';
/** One list per kind, open first; within it the oldest report first (that is the one to chase). */
export function filterExceptions(rows: ExceptionRecord[], kind: ExceptionKind, filter: ExceptionFilter): ExceptionRecord[] {
  return rows.filter((row) => row.kind === kind && (filter === 'open' ? row.open : !row.open))
    .sort((a, b) => (filter === 'open' ? a.reportedAt.localeCompare(b.reportedAt) : (b.closedAt ?? '').localeCompare(a.closedAt ?? '')) || a.id.localeCompare(b.id));
}
export function exceptionCounts(rows: ExceptionRecord[]) {
  const open = rows.filter((row) => row.open);
  return {
    missing: open.filter((row) => row.kind === 'MISSING').length,
    missingUnits: open.filter((row) => row.kind === 'MISSING').reduce((sum, row) => sum + row.quantity, 0),
    overdue: open.filter((row) => row.overdue).length,
    notSellable: open.filter((row) => row.kind === 'NOT_SELLABLE').length,
  };
}
/** Units of one product this branch holds aside, per kind. */
export function heldForProduct(rows: ExceptionRecord[], productId: string) {
  const open = rows.filter((row) => row.open && row.productId === productId);
  const sum = (kind: ExceptionKind) => open.filter((row) => row.kind === kind).reduce((total, row) => total + row.quantity, 0);
  return { missing: sum('MISSING'), notSellable: sum('NOT_SELLABLE') };
}

/** What the PC allows; it checks again when it applies the action. Staff phones report and view only. */
export const canCloseMissing = (row: ExceptionRecord, role: string, branchId: string) =>
  row.kind === 'MISSING' && row.open && role === 'ADMIN' && row.branchId === branchId;

export interface ReportPayload { productId: string; kind: ExceptionKind; quantity: number; reason: string; notes?: string; status?: 'WAITING_REPAIR' | 'SENT_TO_SUPPLIER'; warehouseId?: string }
export function reportPayload(input: { productId: string; kind: ExceptionKind; quantity: number; available: number; reason: string; notes: string; status?: 'WAITING_REPAIR' | 'SENT_TO_SUPPLIER'; warehouseId?: string }): ReportPayload {
  if (!input.productId) throw new Error('Choose a product.');
  if (!Number.isInteger(input.quantity) || input.quantity < 1) throw new Error('Enter at least one unit.');
  if (input.quantity > input.available) throw new Error(`Only ${input.available} sellable here.`);
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say why.');
  if (reason.length > 1000) throw new Error('Reason is too long.');
  const notes = input.notes.trim();
  return { productId: input.productId, kind: input.kind, quantity: input.quantity, reason, ...(notes ? { notes: notes.slice(0, 2000) } : {}),
    ...(input.kind === 'NOT_SELLABLE' ? { status: input.status ?? 'WAITING_REPAIR' } : {}),
    ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}) };
}

export interface ClosePayload { exceptionId: string; reason: 'FOUND' | 'LOST'; note?: string }
export function closePayload(row: ExceptionRecord, reason: 'FOUND' | 'LOST' | null, note: string, role: string, branchId: string): ClosePayload {
  if (!canCloseMissing(row, role, branchId)) throw new Error('Only an admin of this branch closes a missing entry.');
  if (!reason) throw new Error('Choose found or lost.');
  const text = note.trim();
  return { exceptionId: row.id, reason, ...(text ? { note: text.slice(0, 2000) } : {}) };
}
