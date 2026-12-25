import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { OutboxRow } from '../offline/outbox';
import { PartialQueueError } from '../funds/funds-actions';
import type { CreateTransferPayload, ReceivePayload } from './transfer-model';

/**
 * A new transfer is created at its source branch. "Send now" queues the send as a
 * second action naming the create, so the shop PC applies them in order.
 */
export async function queueTransfer(submissionKey: string, payload: CreateTransferPayload, label: string, sendNow: boolean,
  places: { productId: string; warehouseId: string }[] = []) {
  const created = await enqueueCloudAction({ type: 'stock_transfer.create', submissionKey, payload: { ...payload },
    summary: `New transfer · ${label}`, branchId: payload.fromBranchId });
  const rows: OutboxRow[] = [created];
  if (!sendNow) return rows;
  try {
    rows.push(await enqueueCloudAction({ type: 'stock_transfer.send', submissionKey: `${submissionKey}:send`,
      payload: { transferActionId: created.id, ...(places.length ? { places } : {}) }, summary: `Send transfer · ${label}`, branchId: payload.fromBranchId }));
  } catch (failure) {
    throw new PartialQueueError(`Saved as a draft, but not sent: ${failure instanceof Error ? failure.message : 'could not save it.'}`, rows);
  }
  return rows;
}

export function queueSend(submissionKey: string, transferId: string, label: string, places: { lineId: string; warehouseId: string }[] = []) {
  return enqueueCloudAction({ type: 'stock_transfer.send', submissionKey, payload: { transferId, ...(places.length ? { places } : {}) }, summary: `Send transfer · ${label}` });
}
export function queueReceive(submissionKey: string, payload: ReceivePayload, label: string) {
  return enqueueCloudAction({ type: 'stock_transfer.receive', submissionKey, payload: { ...payload }, summary: `Receive transfer · ${label}` });
}
export function queueCancel(submissionKey: string, payload: { transferId: string; fromStatus: 'DRAFT' | 'SENT'; reason: string }, label: string) {
  return enqueueCloudAction({ type: 'stock_transfer.cancel', submissionKey, payload: { ...payload }, summary: `Cancel transfer · ${label}` });
}
