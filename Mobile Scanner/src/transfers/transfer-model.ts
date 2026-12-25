import { normalizeScanCode } from '@shared/scan-code';
import type { KitTone } from '../kit/tone';

/** A `stock_transfer_out` / `stock_transfer_in` record as the shop PC sends it. No cost is in it. */
export type TransferStatus = 'DRAFT' | 'SENT' | 'RECEIVED' | 'CANCELLED';
export interface TransferLine {
  id: string; productId: string; quantity: number; receivedQuantity: number | null; shortQuantity: number | null;
  name: string; model: string; sku: string; barcode: string | null;
}
export interface TransferRecord {
  id: string; branchId: string; number: string; status: TransferStatus;
  fromBranch: { id: string; name: string }; toBranch: { id: string; name: string };
  lines: TransferLine[];
  notes: string | null; shortReason: string | null; cancelReason: string | null;
  createdAt: string; createdByName: string | null; sentAt: string | null; sentByName: string | null;
  receivedAt: string | null; receivedByName: string | null; cancelledAt: string | null; cancelledByName: string | null;
}
export interface TransferBranch { id: string; name: string; isActive: boolean }

/** 'in' when the selected branch receives it, 'out' when it sends it. */
export const transferSide = (transfer: TransferRecord, branchId: string) => (transfer.toBranch.id === branchId ? 'in' : 'out');

export type TransferFilter = 'receive' | 'send' | 'way' | 'done' | 'all';
export const TRANSFER_FILTERS: { value: TransferFilter; label: string }[] = [
  { value: 'receive', label: 'To receive' }, { value: 'send', label: 'To send' }, { value: 'way', label: 'On the way' },
  { value: 'done', label: 'Closed' }, { value: 'all', label: 'All' },
];
export function inFilter(transfer: TransferRecord, filter: TransferFilter, branchId: string) {
  const incoming = transferSide(transfer, branchId) === 'in';
  if (filter === 'receive') return incoming && transfer.status === 'SENT';
  if (filter === 'send') return !incoming && transfer.status === 'DRAFT';
  if (filter === 'way') return !incoming && transfer.status === 'SENT';
  if (filter === 'done') return transfer.status === 'RECEIVED' || transfer.status === 'CANCELLED';
  return true;
}
export const filterTransfers = (transfers: TransferRecord[], filter: TransferFilter, branchId: string) =>
  transfers.filter((transfer) => inFilter(transfer, filter, branchId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.number.localeCompare(a.number));
export const transferCounts = (transfers: TransferRecord[], branchId: string) =>
  Object.fromEntries(TRANSFER_FILTERS.map(({ value }) => [value, transfers.filter((item) => inFilter(item, value, branchId)).length])) as Record<TransferFilter, number>;

const STATUS: Record<TransferStatus, { label: string; tone: KitTone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' }, SENT: { label: 'Sent', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'success' }, CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
export const transferStatus = (status: TransferStatus) => STATUS[status];
export const unitCount = (transfer: TransferRecord) => transfer.lines.reduce((sum, line) => sum + line.quantity, 0);

/** What the PC allows from this branch and role; it checks again when it applies the action. */
export const canSend = (transfer: TransferRecord, branchId: string) => transfer.status === 'DRAFT' && transfer.fromBranch.id === branchId;
export const canReceive = (transfer: TransferRecord, branchId: string) => transfer.status === 'SENT' && transfer.toBranch.id === branchId;
export const canCancel = (transfer: TransferRecord, branchId: string, role: string) =>
  transfer.fromBranch.id === branchId && (transfer.status === 'DRAFT' || (transfer.status === 'SENT' && role === 'ADMIN'));

export interface NewLine { productId: string; name: string; quantity: number }
export function addLine(lines: NewLine[], product: { id: string; name: string }): NewLine[] {
  return lines.some((line) => line.productId === product.id)
    ? lines.map((line) => (line.productId === product.id ? { ...line, quantity: line.quantity + 1 } : line))
    : [...lines, { productId: product.id, name: product.name, quantity: 1 }];
}
export interface CreateTransferPayload { fromBranchId: string; toBranchId: string; items: { productId: string; quantity: number }[]; notes?: string }
export function createPayload(input: { fromBranchId: string; toBranchId: string; lines: NewLine[]; notes: string }): CreateTransferPayload {
  if (!input.fromBranchId) throw new Error('Choose a branch first.');
  if (!input.toBranchId || input.toBranchId === input.fromBranchId) throw new Error('Choose the branch that receives it.');
  if (!input.lines.length) throw new Error('Add at least one product.');
  if (input.lines.length > 100) throw new Error('At most 100 products in one transfer.');
  if (input.lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100000))
    throw new Error('Each quantity must be a whole number above zero.');
  const notes = input.notes.trim();
  return { fromBranchId: input.fromBranchId, toBranchId: input.toBranchId,
    items: input.lines.map(({ productId, quantity }) => ({ productId, quantity })), ...(notes ? { notes } : {}) };
}

/** Units counted on arrival, by line id. */
export type Counted = Record<string, number>;
/** A scanned barcode or SKU counts one unit on its line; the message says why it did not. */
export function countScan(transfer: TransferRecord, counted: Counted, code: string): { counted: Counted; message?: string } {
  const normalized = normalizeScanCode(code);
  const wanted = (normalized.ok ? normalized.code : code.trim()).toLowerCase();
  const matches = transfer.lines.filter((line) => line.barcode?.toLowerCase() === wanted || line.sku.toLowerCase() === wanted);
  if (!matches.length) return { counted, message: 'Not on this transfer' };
  const line = matches.find((item) => (counted[item.id] ?? 0) < item.quantity);
  if (!line) return { counted, message: `${matches[0]!.name}: all already counted` };
  return { counted: { ...counted, [line.id]: (counted[line.id] ?? 0) + 1 } };
}
export const missingUnits = (transfer: TransferRecord, counted: Counted) =>
  transfer.lines.reduce((sum, line) => sum + (line.quantity - (counted[line.id] ?? 0)), 0);

export interface ReceivePayload { transferId: string; items: { lineId: string; receivedQuantity: number; shortQuantity: number; warehouseId?: string }[]; shortReason?: string }

/** The chosen warehouse of each line that has one; a line left on the shop floor is not named. */
export const linePlaces = (lines: { id: string }[], chosen: Record<string, string>) =>
  lines.flatMap((line) => (chosen[line.id] ? [{ lineId: line.id, warehouseId: chosen[line.id]! }] : []));
/** The same before the PC has given the lines ids ("Send now" of a new transfer). */
export const productPlaces = (lines: NewLine[], chosen: Record<string, string>) =>
  lines.flatMap((line) => (chosen[line.productId] ? [{ productId: line.productId, warehouseId: chosen[line.productId]! }] : []));
/** Every line is accounted for. Only an administrator may close a transfer short, with a reason. */
export function receivePayload(transfer: TransferRecord, counted: Counted, role: string, shortReason: string, places: Record<string, string> = {}): ReceivePayload {
  const items = transfer.lines.map((line) => {
    const received = counted[line.id] ?? 0;
    if (!Number.isInteger(received) || received < 0 || received > line.quantity) throw new Error(`${line.name}: count between 0 and ${line.quantity}.`);
    return { lineId: line.id, receivedQuantity: received, shortQuantity: line.quantity - received,
      ...(received > 0 && places[line.id] ? { warehouseId: places[line.id] } : {}) };
  });
  const short = items.some((item) => item.shortQuantity > 0);
  if (short && role !== 'ADMIN') throw new Error('Count every unit. Only an admin can receive a transfer short.');
  const reason = shortReason.trim();
  if (short && !reason) throw new Error('Say what is missing.');
  return { transferId: transfer.id, items, ...(short ? { shortReason: reason } : {}) };
}

export function cancelPayload(transfer: TransferRecord, reason: string, branchId: string, role: string) {
  if (!canCancel(transfer, branchId, role)) throw new Error('This transfer can no longer be cancelled here.');
  const text = reason.trim();
  if (!text) throw new Error('Say why it is cancelled.');
  return { transferId: transfer.id, fromStatus: transfer.status as 'DRAFT' | 'SENT', reason: text };
}
