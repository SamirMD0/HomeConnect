import { enqueueCloudAction } from '../offline/outbox-runtime';
import { requestLabel, type PrintRequestPayload } from './card-model';

/**
 * A print request goes through the outbox. The action id is the PC's repeat key, so a resend never queues a
 * second print. One submission key per form submission keeps a crash between saving and the screen from
 * queueing it twice.
 */
export function queuePrintRequest(submissionKey: string, payload: PrintRequestPayload) {
  return enqueueCloudAction({ type: 'print_job.create', submissionKey, payload: { ...payload }, summary: `Print · ${requestLabel(payload.kind, payload.productIds.length, payload.copies)}` });
}
