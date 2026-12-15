import { enqueueCloudAction } from '../offline/outbox-runtime';
import { formatMoney } from '@shared/money-format';
import type { CreateReturnPayload, ReviewPayload, ReversePayload } from './return-model';

/**
 * Return actions go through the outbox. The action id is the PC's repeat key, so a
 * resend never posts a second return. One submission key per form submission keeps
 * a crash between saving and the screen from queueing it twice.
 */
export function queueReturn(submissionKey: string, payload: CreateReturnPayload, label: string) {
  return enqueueCloudAction({ type: 'sales_return.create', submissionKey, payload: { ...payload }, summary: `Return · ${label}` });
}
export function queueReview(submissionKey: string, payload: ReviewPayload, label: string) {
  const verb = payload.decision === 'approve' ? 'Approve' : payload.decision === 'reject' ? 'Reject' : 'Mark reviewed';
  return enqueueCloudAction({ type: 'sales_return.review', submissionKey, payload: { ...payload }, summary: `${verb} return · ${label}` });
}
export function queueReverse(submissionKey: string, payload: ReversePayload, label: string) {
  return enqueueCloudAction({ type: 'sales_return.reverse', submissionKey, payload: { ...payload }, summary: `Reverse return · ${label}` });
}
export const returnLabel = (orderNumber: string, amount: string, currency: string) => `${orderNumber} · ${formatMoney(amount, currency as 'USD' | 'LBP')}`;
