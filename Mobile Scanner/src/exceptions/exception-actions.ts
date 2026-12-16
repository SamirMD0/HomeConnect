import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { ClosePayload, ReportPayload } from './exception-model';

/** The phone's action id becomes the PC's repeat key, so a resend never reports twice. */
export function queueReport(submissionKey: string, payload: ReportPayload, label: string, branchId: string) {
  return enqueueCloudAction({ type: 'stock_exception.report', submissionKey, payload: { ...payload },
    summary: `${payload.kind === 'MISSING' ? 'Missing' : 'Not sellable'} · ${payload.quantity} × ${label}`, branchId });
}
export function queueClose(submissionKey: string, payload: ClosePayload, label: string) {
  return enqueueCloudAction({ type: 'stock_exception.close', submissionKey, payload: { ...payload },
    summary: `${payload.reason === 'FOUND' ? 'Found' : 'Lost'} · ${label}` });
}
