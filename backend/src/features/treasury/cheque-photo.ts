import { randomUUID } from 'node:crypto';
import type { ChequePhotoSide } from '@prisma/client';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { treasuryActor, treasuryWriteBranch, type TreasuryTx } from './treasury-policy';
import { treasuryReadContext } from './treasury-reads';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DiskReceiptStorage } from '../suppliers/receipts/receipt-storage';
import { RECEIPT_LIMITS } from '../suppliers/receipts/receipts.service';

/**
 * Front and back photos of a cheque (M2). Stored exactly like expense photos:
 * a server-named file on the PC disk (or the row's `data` in hosted mode),
 * served only through the authed route below.
 *
 * Who may attach: an admin, or the user who recorded the cheque, in the
 * cheque's own branch. Who may view: administrators, as for the cheque
 * register itself (`listCheques`).
 */
const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' };
export const chequePhotoSide = (value: 'front' | 'back'): ChequePhotoSide => (value === 'front' ? 'FRONT' : 'BACK');
const sideLabel = (side: ChequePhotoSide) => (side === 'FRONT' ? 'front' : 'back');

async function attachableCheque(tx: TreasuryTx, chequeId: string, userId: string, branchId: string, side: ChequePhotoSide) {
  const actor = await treasuryActor(tx, userId, branchId);
  const cheque = await tx.cheque.findFirst({ where: { id: chequeId, branchId }, include: { photos: { where: { side }, select: { id: true } } } });
  // Another user's cheque reads as missing to staff, as the register hides it from them.
  if (!cheque || (actor.role !== 'ADMIN' && cheque.createdById !== actor.id)) throw new NotFoundError('Cheque not found');
  if (cheque.photos.length) throw new AppError(`A ${sideLabel(side)} photo is already attached to this cheque`, 409, 'CHEQUE_PHOTO_EXISTS');
  return { actor, cheque };
}

export async function storeChequePhoto(input: { chequeId: string; userId: string; side: ChequePhotoSide; mime: string; bytes: Buffer }, scope: BranchScope) {
  const branchId = treasuryWriteBranch(scope);
  if (!RECEIPT_LIMITS.allowedMimes.includes(input.mime)) throw new ValidationError('Use a JPEG, PNG, HEIC, HEIF, or WebP image');
  if (!input.bytes.length || input.bytes.length > RECEIPT_LIMITS.maxBytes) throw new ValidationError('The cheque image must be between 1 byte and 8 MB');
  await runFinancialTransaction(tx => attachableCheque(tx, input.chequeId, input.userId, branchId, input.side));
  const id = randomUUID(), filename = `${id}.${extensions[input.mime]}`;
  const inDatabase = process.env.HOSTED_MODE === 'true' || process.env.RECEIPT_STORAGE === 'db';
  const storage = new DiskReceiptStorage();
  if (!inDatabase) await storage.put({ id, filename }, input.bytes);
  try {
    return await runFinancialTransaction(async tx => {
      const { actor, cheque } = await attachableCheque(tx, input.chequeId, input.userId, branchId, input.side);
      return tx.chequePhoto.create({ data: { id, chequeId: cheque.id, side: input.side, filename, mime: input.mime, bytes: input.bytes.length,
        createdById: actor.id, ...(inDatabase ? { data: input.bytes } : {}) },
      select: { id: true, chequeId: true, side: true, filename: true, mime: true, bytes: true, createdAt: true } });
    });
  } catch (error) {
    if (!inDatabase) await storage.delete({ id, filename });
    // Two uploads of one side at once: the loser sees the same answer as a repeat.
    if ((error as { code?: string }).code === 'P2002') throw new AppError(`A ${sideLabel(input.side)} photo is already attached to this cheque`, 409, 'CHEQUE_PHOTO_EXISTS');
    throw error;
  }
}

export async function getChequePhoto(chequeId: string, side: ChequePhotoSide, userId: string, scope: BranchScope) {
  const photo = await runFinancialTransaction(async tx => {
    const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
    if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view the cheque register');
    const cheque = await tx.cheque.findFirst({ where: { id: chequeId, branchId: { in: branchIds } }, include: { photos: { where: { side } } } });
    if (!cheque) throw new NotFoundError('Cheque not found');
    return cheque.photos[0];
  });
  if (!photo) throw new NotFoundError(`The cheque ${sideLabel(side)} photo was not found`);
  const bytes = photo.data ? Buffer.from(photo.data) : await new DiskReceiptStorage().get(photo);
  return { photo: { id: photo.id, mime: photo.mime, filename: photo.filename }, bytes };
}
