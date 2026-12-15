import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { OutboxRow } from '../offline/outbox';
import { PartialQueueError } from '../funds/funds-actions';
import { jobPhotoPayload, type CreateJobPayload, type JobStatus, type PhotoStage, STATUS_LABELS } from './repair-model';

const reason = (failure: unknown) => (failure instanceof Error ? failure.message : 'Could not save it.');

/**
 * Photos follow their job, one per action (the relay's limit). Each names the
 * job's create action, or the job when the PC already has it. Submission keys
 * stop a crash between saving and the screen from queueing anything twice.
 */
async function queuePhotos(submissionKey: string, target: { jobActionId: string } | { serviceJobId: string }, stage: PhotoStage,
  photos: string[], label: string, rows: OutboxRow[]) {
  for (const [index, uri] of photos.entries()) {
    try {
      rows.push(await enqueueCloudAction({
        type: 'service_job.photo', submissionKey: `${submissionKey}:${stage}:${index}`, payload: jobPhotoPayload(target, stage),
        summary: `Repair photo ${index + 1} · ${label}`, photo: { uri, mime: 'image/jpeg' },
      }));
    } catch (failure) {
      throw new PartialQueueError(`Photo ${index + 1} was not saved: ${reason(failure)}`, rows);
    }
  }
  return rows;
}

export async function queueNewJob(submissionKey: string, payload: CreateJobPayload, label: string, photos: string[]) {
  const job = await enqueueCloudAction({ type: 'service_job.create', submissionKey, payload: { ...payload }, summary: `New repair · ${label}` });
  return queuePhotos(submissionKey, { jobActionId: job.id }, 'intake', photos, label, [job]);
}

export function queueJobPhotos(submissionKey: string, serviceJobId: string, stage: PhotoStage, photos: string[], label: string) {
  return queuePhotos(submissionKey, { serviceJobId }, stage, photos, label, []);
}

export function queueJobStatus(submissionKey: string, payload: { serviceJobId: string; fromStatus: JobStatus; status: JobStatus }, label: string) {
  return enqueueCloudAction({ type: 'service_job.status', submissionKey, payload: { ...payload }, summary: `${STATUS_LABELS[payload.status]} · ${label}` });
}

/** Hand back: the move to "returned to customer", then any handed-back photos on the job. */
export async function queueHandBack(submissionKey: string, payload: { serviceJobId: string; fromStatus: JobStatus; status: JobStatus }, label: string, photos: string[]) {
  const moved = await queueJobStatus(submissionKey, payload, label);
  try {
    return [moved, ...(await queuePhotos(submissionKey, { serviceJobId: payload.serviceJobId }, 'delivery', photos, label, []))];
  } catch (failure) {
    if (failure instanceof PartialQueueError) throw new PartialQueueError(failure.message, [moved, ...failure.rows]);
    throw failure;
  }
}

export function queueJobUpdate(submissionKey: string, payload: Record<string, unknown>, label: string) {
  return enqueueCloudAction({ type: 'service_job.update', submissionKey, payload: { ...payload }, summary: `Repair notes · ${label}` });
}

export function queueJobCancel(submissionKey: string, payload: { serviceJobId: string; reason?: string }, label: string) {
  return enqueueCloudAction({ type: 'service_job.cancel', submissionKey, payload: { ...payload }, summary: `Cancel repair · ${label}` });
}

export function queueJobReopen(submissionKey: string, payload: { serviceJobId: string; status: JobStatus; reason?: string }, label: string) {
  return enqueueCloudAction({ type: 'service_job.reopen', submissionKey, payload: { ...payload }, summary: `Reopen repair · ${label}` });
}

export function queueWarrantyLookup(submissionKey: string, payload: { productId?: string; serialNumber?: string; customerId?: string }, label: string) {
  return enqueueCloudAction({ type: 'warranty.lookup', submissionKey, payload: { ...payload }, summary: `Warranty check · ${label}` });
}
