import { randomUUID } from 'node:crypto';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { treasuryWriteBranch, type TreasuryTx } from './treasury-policy';
import { expenseReadWhere } from './expenses';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DiskReceiptStorage } from '../suppliers/receipts/receipt-storage';
import { RECEIPT_LIMITS } from '../suppliers/receipts/receipts.service';

const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' };
async function visibleExpense(tx: TreasuryTx, id: string, userId: string, scope: BranchScope) {
  const where = await expenseReadWhere(tx, userId, scope);
  const expense = await tx.expense.findFirst({ where: { AND: [where, { id }] }, include: { photo: true } });
  if (!expense) throw new NotFoundError('Expense not found');
  return expense;
}

/** Same disk filenames, MIME/size limits and orphan cleanup pattern as supplier bill photos. */
export async function storeExpensePhoto(input: { expenseId: string; userId: string; mime: string; bytes: Buffer }, scope: BranchScope) {
  const branchId = treasuryWriteBranch(scope);
  if (!RECEIPT_LIMITS.allowedMimes.includes(input.mime)) throw new ValidationError('Use a JPEG, PNG, HEIC, HEIF, or WebP image');
  if (!input.bytes.length || input.bytes.length > RECEIPT_LIMITS.maxBytes) throw new ValidationError('The bill image must be between 1 byte and 8 MB');
  await runFinancialTransaction(async tx => {
    const expense = await visibleExpense(tx, input.expenseId, input.userId, scope);
    if (expense.branchId !== branchId) throw new NotFoundError('Expense not found');
    if (expense.photo) throw new AppError('A bill photo is already attached', 409, 'EXPENSE_PHOTO_EXISTS');
    if (expense.reversedAt) throw new ValidationError('A reversed expense cannot receive a bill photo');
  });
  const id = randomUUID(), filename = `${id}.${extensions[input.mime]}`;
  const inDatabase = process.env.HOSTED_MODE === 'true' || process.env.RECEIPT_STORAGE === 'db';
  const storage = new DiskReceiptStorage();
  if (!inDatabase) await storage.put({ id, filename }, input.bytes);
  try {
    return await runFinancialTransaction(async tx => {
      const expense = await visibleExpense(tx, input.expenseId, input.userId, scope);
      if (expense.photo) throw new AppError('A bill photo is already attached', 409, 'EXPENSE_PHOTO_EXISTS');
      if (expense.reversedAt) throw new ValidationError('A reversed expense cannot receive a bill photo');
      return tx.expensePhoto.create({ data: { id, expenseId: expense.id, filename, mime: input.mime, bytes: input.bytes.length,
        ...(inDatabase ? { data: input.bytes } : {}) }, select: { id: true, expenseId: true, filename: true, mime: true, bytes: true, createdAt: true } });
    });
  } catch (error) {
    if (!inDatabase) await storage.delete({ id, filename });
    throw error;
  }
}

export async function getExpensePhoto(expenseId: string, userId: string, scope: BranchScope) {
  const expense = await runFinancialTransaction(tx => visibleExpense(tx, expenseId, userId, scope));
  const photo = expense.photo;
  if (!photo) throw new NotFoundError('Expense bill photo not found');
  const bytes = photo.data ? Buffer.from(photo.data) : await new DiskReceiptStorage().get(photo);
  return { photo: { id: photo.id, mime: photo.mime, filename: photo.filename }, bytes };
}
