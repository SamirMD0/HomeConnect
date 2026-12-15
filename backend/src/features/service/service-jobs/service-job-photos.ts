import { randomUUID } from 'node:crypto';
import { Prisma, ServiceJobPhotoStage } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { writeBranch, type BranchScope } from '../../branches/branch-scope';
import { DiskReceiptStorage } from '../../suppliers/receipts/receipt-storage';
import { RECEIPT_LIMITS } from '../../suppliers/receipts/receipts.service';

/**
 * Photos of a service job (M3): several per stage (intake when the device comes
 * in, delivery when it goes back). Stored exactly like cheque and expense photos:
 * a server-named file on the PC disk (or the row's `data` in hosted mode), served
 * only through the authed routes.
 *
 * Who may attach and view: anyone who may work the job, in the job's own branch.
 * The service routes have no role limit (staff receive and update jobs), so the
 * photos have none either; the branch is the boundary.
 *
 * Repeats: an upload may carry a client key (a phone's action id). The same key
 * on the same job answers with the photo it stored the first time.
 */
export const SERVICE_JOB_PHOTO_LIMIT = 30;
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' };
export const serviceJobPhotoStage = (value: 'intake' | 'delivery'): ServiceJobPhotoStage =>
  value === 'intake' ? ServiceJobPhotoStage.INTAKE : ServiceJobPhotoStage.DELIVERY;
const photoSelect = { id: true, serviceJobId: true, stage: true, mime: true, bytes: true, createdAt: true,
  createdBy: { select: { id: true, fullName: true } } } satisfies Prisma.ServiceJobPhotoSelect;
export type ServiceJobPhotoView = Prisma.ServiceJobPhotoGetPayload<{ select: typeof photoSelect }>;

type Tx = Prisma.TransactionClient;
async function jobInBranch(tx: Tx, serviceJobId: string, branchIds: string[]) {
  const job = await tx.serviceJob.findFirst({ where: { id: serviceJobId, branchId: { in: branchIds } }, select: { id: true } });
  if (!job) throw new NotFoundError('Service job not found');
  return job;
}

/** The photo this key stored earlier, if any. A key used on another job is a conflict. */
async function repeated(tx: Tx, clientKey: string | null, serviceJobId: string) {
  if (!clientKey) return null;
  const earlier = await tx.serviceJobPhoto.findUnique({ where: { clientKey }, select: photoSelect });
  if (!earlier) return null;
  if (earlier.serviceJobId !== serviceJobId) throw new AppError('This photo key was already used on another service job', 409, 'IDEMPOTENCY_CONFLICT');
  return earlier;
}

export function photoClientKey(value: string | undefined): string | null {
  const key = value?.trim();
  if (!key) return null;
  if (!CLIENT_KEY.test(key)) throw new ValidationError('The photo key must be 8 to 128 safe characters');
  return key;
}

export async function storeServiceJobPhoto(input: {
  serviceJobId: string; userId: string; stage: ServiceJobPhotoStage; mime: string; bytes: Buffer; clientKey: string | null;
}, scope: BranchScope): Promise<{ photo: ServiceJobPhotoView; repeated: boolean }> {
  const branchId = writeBranch(scope);
  if (!RECEIPT_LIMITS.allowedMimes.includes(input.mime)) throw new ValidationError('Use a JPEG, PNG, HEIC, HEIF, or WebP image');
  if (!input.bytes.length || input.bytes.length > RECEIPT_LIMITS.maxBytes) throw new ValidationError('The photo must be between 1 byte and 8 MB');
  const check = async (tx: Tx) => {
    await jobInBranch(tx, input.serviceJobId, [branchId]);
    const earlier = await repeated(tx, input.clientKey, input.serviceJobId);
    if (earlier) return earlier;
    const count = await tx.serviceJobPhoto.count({ where: { serviceJobId: input.serviceJobId } });
    if (count >= SERVICE_JOB_PHOTO_LIMIT) {
      throw new AppError(`A service job keeps at most ${SERVICE_JOB_PHOTO_LIMIT} photos`, 409, 'SERVICE_JOB_PHOTO_LIMIT');
    }
    return null;
  };
  const first = await prisma.$transaction(check);
  if (first) return { photo: first, repeated: true };
  const id = randomUUID(), filename = `${id}.${extensions[input.mime]}`;
  const inDatabase = process.env.HOSTED_MODE === 'true' || process.env.RECEIPT_STORAGE === 'db';
  const storage = new DiskReceiptStorage();
  if (!inDatabase) await storage.put({ id, filename }, input.bytes);
  try {
    return await prisma.$transaction(async (tx) => {
      const earlier = await check(tx);
      if (earlier) {
        if (!inDatabase) await storage.delete({ id, filename });
        return { photo: earlier, repeated: true };
      }
      const photo = await tx.serviceJobPhoto.create({
        data: { id, serviceJobId: input.serviceJobId, stage: input.stage, filename, mime: input.mime, bytes: input.bytes.length,
          clientKey: input.clientKey, createdById: input.userId, ...(inDatabase ? { data: input.bytes } : {}) },
        select: photoSelect,
      });
      return { photo, repeated: false };
    });
  } catch (error) {
    if (!inDatabase) await storage.delete({ id, filename });
    // Two uploads with one key at once: the loser answers with the winner's photo.
    if ((error as { code?: string }).code === 'P2002' && input.clientKey) {
      const earlier = await prisma.$transaction((tx) => repeated(tx, input.clientKey, input.serviceJobId));
      if (earlier) return { photo: earlier, repeated: true };
    }
    throw error;
  }
}

export async function listServiceJobPhotos(serviceJobId: string, scope: BranchScope) {
  return prisma.$transaction(async (tx) => {
    await jobInBranch(tx, serviceJobId, scope.branchIds);
    return tx.serviceJobPhoto.findMany({ where: { serviceJobId }, select: photoSelect, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  });
}

export async function getServiceJobPhoto(serviceJobId: string, photoId: string, scope: BranchScope) {
  const photo = await prisma.$transaction(async (tx) => {
    await jobInBranch(tx, serviceJobId, scope.branchIds);
    return tx.serviceJobPhoto.findFirst({ where: { id: photoId, serviceJobId } });
  });
  if (!photo) throw new NotFoundError('Service job photo not found');
  const bytes = photo.data ? Buffer.from(photo.data) : await new DiskReceiptStorage().get(photo);
  return { photo: { id: photo.id, mime: photo.mime }, bytes };
}

/** Photos per stage, for the job's sync record and lists. */
export async function serviceJobPhotoCounts(serviceJobId: string, tx: Pick<Tx, 'serviceJobPhoto'> = prisma) {
  const groups = await tx.serviceJobPhoto.groupBy({ by: ['stage'], where: { serviceJobId }, _count: { _all: true } });
  const count = (stage: ServiceJobPhotoStage) => groups.find((group) => group.stage === stage)?._count._all ?? 0;
  return { intake: count(ServiceJobPhotoStage.INTAKE), delivery: count(ServiceJobPhotoStage.DELIVERY) };
}
