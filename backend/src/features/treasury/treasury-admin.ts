import { type CashBoxKind, type Currency } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';

export async function seedBranchBoxes(tx: TreasuryTx, branchId: string) {
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { createdById: true } });
  return tx.cashBox.createMany({ data: [
    { branchId, name: 'Cash USD', kind: 'BRANCH_CASH', currency: 'USD' },
    { branchId, name: 'Cash LBP', kind: 'BRANCH_CASH', currency: 'LBP' },
    { branchId, name: 'Bank USD', kind: 'BANK', currency: 'USD' },
    { branchId, name: 'Cheque wallet USD', kind: 'CHEQUE_WALLET', currency: 'USD', openedAt: new Date(), openedById: branch.createdById },
    { branchId, name: 'Cheque wallet LBP', kind: 'CHEQUE_WALLET', currency: 'LBP', openedAt: new Date(), openedById: branch.createdById },
  ] });
}

export async function createBox(tx: TreasuryTx, input: { branchId: string; userId: string; name: string; kind: Exclude<CashBoxKind, 'CUSTODY'>; currency: Currency; allowNegative?: boolean }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'CREATE_CASH_BOX');
  if (input.allowNegative && input.kind !== 'BANK') throw new ValidationError('Only bank boxes may allow overdraft');
  return tx.cashBox.create({ data: { branchId: input.branchId, name: input.name, kind: input.kind, currency: input.currency, allowNegative: input.allowNegative ?? false } });
}

export async function updateBox(tx: TreasuryTx, input: { branchId: string; userId: string; boxId: string; name?: string; isActive?: boolean; allowNegative?: boolean }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'UPDATE_CASH_BOX', input.boxId);
  const box = await tx.cashBox.findFirst({ where: { id: input.boxId, branchId: input.branchId } });
  if (!box) throw new NotFoundError('Cash box not found');
  if (input.allowNegative && box.kind !== 'BANK') throw new ValidationError('Only bank boxes may allow overdraft');
  if (input.allowNegative === false && box.openedAt && box.balance.lt(0)) throw new ValidationError('Clear the bank overdraft before disabling it');
  if (input.isActive === false && await tx.treasuryVoucher.count({ where: { status: 'PENDING', OR: [{ fromBoxId: box.id }, { toBoxId: box.id }] } })) throw new ValidationError('Decide pending handovers before deactivating this box');
  const { name, isActive, allowNegative } = input;
  const changed = await tx.cashBox.updateMany({ where: { id: box.id, version: box.version }, data: { name, isActive, allowNegative, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  return tx.cashBox.findUniqueOrThrow({ where: { id: box.id } });
}

export async function setKeeper(tx: TreasuryTx, input: { branchId: string; userId: string; boxId: string; keeperUserId: string; remove?: boolean }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, input.remove ? 'REMOVE_CASH_BOX_KEEPER' : 'SET_CASH_BOX_KEEPER', input.boxId);
  const box = await tx.cashBox.findFirst({ where: { id: input.boxId, branchId: input.branchId } });
  if (!box) throw new NotFoundError('Cash box not found');
  if (box.kind === 'CUSTODY') throw new ValidationError('Custody belongs to its owner and cannot have keepers');
  if (input.remove) { await tx.cashBoxKeeper.deleteMany({ where: { boxId: box.id, userId: input.keeperUserId } }); return { removed: true }; }
  await treasuryActor(tx, input.keeperUserId, input.branchId);
  return tx.cashBoxKeeper.upsert({ where: { boxId_userId: { boxId: box.id, userId: input.keeperUserId } }, update: {}, create: { boxId: box.id, userId: input.keeperUserId, grantedById: input.userId } });
}
