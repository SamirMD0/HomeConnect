import { formatMoney } from '@shared/money-format';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { OutboxRow } from '../offline/outbox';
import { PartialQueueError } from '../funds/funds-actions';
import { chequePhotoPayload, type ChequeDecision, type ChequeReceivePayload, type ChequeSide } from './cheque-model';

const reason = (failure: unknown) => (failure instanceof Error ? failure.message : 'Could not save it.');

/**
 * The cheque first; each photo follows as its own action (one photo per action,
 * the relay's limit), naming the cheque's action id. Submission keys stop a
 * crash between saving and the screen from queueing anything twice.
 */
export async function queueChequeReceive(submissionKey: string, payload: ChequeReceivePayload, customerName: string,
  photos: Partial<Record<ChequeSide, string | null>>) {
  const label = `${payload.cheque.bankName} ${payload.cheque.number}`;
  const cheque = await enqueueCloudAction({
    type: 'cheque.receive', submissionKey, payload: { ...payload },
    summary: `Cheque · ${customerName} · ${formatMoney(payload.amount, payload.currency)}`,
  });
  const rows: OutboxRow[] = [cheque];
  for (const side of ['front', 'back'] as const) {
    const uri = photos[side];
    if (!uri) continue;
    try {
      rows.push(await enqueueCloudAction({
        type: 'cheque.photo', submissionKey: `${submissionKey}:${side}`, payload: chequePhotoPayload(cheque.id, side),
        summary: `Cheque ${side} photo · ${label}`, photo: { uri, mime: 'image/jpeg' },
      }));
    } catch (failure) {
      throw new PartialQueueError(`The cheque is queued, but its ${side} photo was not saved: ${reason(failure)}`, rows);
    }
  }
  return rows;
}

export function queueChequeDecision(submissionKey: string, action: { type: `cheque.${ChequeDecision}`; payload: Record<string, unknown> }, label: string) {
  const verb = { 'cheque.deposit': 'Deposit', 'cheque.clear': 'Clear', 'cheque.bounce': 'Bounce' }[action.type];
  return enqueueCloudAction({ type: action.type, submissionKey, payload: { ...action.payload }, summary: `${verb} cheque · ${label}` });
}
