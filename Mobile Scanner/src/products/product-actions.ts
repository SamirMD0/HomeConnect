import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { OutboxRow } from '../offline/outbox';
import { PartialQueueError } from '../funds/funds-actions';
import type { CreateProductPayload } from './product-model';

/** The product first; its photo follows as a second action naming the create. */
export async function queueNewProduct(submissionKey: string, payload: CreateProductPayload, photoUri: string | null) {
  const created = await enqueueCloudAction({ type: 'product.create', submissionKey, payload: { ...payload }, summary: `New product · ${payload.name}` });
  const rows: OutboxRow[] = [created];
  if (!photoUri) return rows;
  try {
    rows.push(await enqueueCloudAction({ type: 'product.image', submissionKey: `${submissionKey}:photo`, payload: { productActionId: created.id },
      summary: `Product photo · ${payload.name}`, photo: { uri: photoUri, mime: 'image/jpeg' } }));
  } catch (failure) {
    throw new PartialQueueError(`The product was saved, but not its photo: ${failure instanceof Error ? failure.message : 'could not save it.'}`, rows);
  }
  return rows;
}
export function queueProductPhoto(submissionKey: string, productId: string, name: string, photoUri: string) {
  return enqueueCloudAction({ type: 'product.image', submissionKey, payload: { productId }, summary: `Product photo · ${name}`,
    photo: { uri: photoUri, mime: 'image/jpeg' } });
}
export function queueProductUpdate(submissionKey: string, payload: { productId: string } & Record<string, unknown>, name: string) {
  return enqueueCloudAction({ type: 'product.update', submissionKey, payload: { ...payload }, summary: `Edit product · ${name}` });
}
export function queuePricing(submissionKey: string, payload: { productId: string; costPrice: string; reason: string }, name: string) {
  return enqueueCloudAction({ type: 'product.pricing', submissionKey, payload: { ...payload }, summary: `Cost price · ${name}` });
}
