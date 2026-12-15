import { prisma } from '../../lib/prisma';
import { AuthenticationError, AuthorizationError, NotFoundError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { voucherDetail } from '../treasury/treasury-reads';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';

/** A phone keeps its user's own vouchers for this many days. */
export const VOUCHER_DAYS = 30;
export const voucherCutoff = (now = new Date()) => new Date(now.getTime() - VOUCHER_DAYS * 86400000);

/** Box facts for pickers. Balances are figures (`my_cash`, `treasury_summary`), never here. */
export async function loadTreasuryBox(id: string, scope: BranchScope) {
  const box = await prisma.cashBox.findFirst({
    where: { id, branchId: { in: scope.branchIds } },
    select: { id: true, branchId: true, name: true, currency: true, kind: true, ownerUserId: true, isActive: true,
      keepers: { select: { userId: true, user: { select: { fullName: true } } } } },
  });
  return box && { ...box, keepers: box.keepers.map(keeper => ({ userId: keeper.userId, name: keeper.user.fullName })) };
}

export function loadExpenseCategory(id: string) {
  return prisma.expenseCategory.findUnique({ where: { id }, select: { id: true, nameEn: true, nameAr: true, kind: true, isActive: true } });
}

/**
 * The voucher as its creator sees it on the PC (`voucherDetail` with the
 * creator's own role and rules), trimmed to what the phone shows. The record
 * carries the creator as its owner, so no other user's phone receives it.
 */
export async function loadTreasuryVoucher(id: string, scope: BranchScope, now = new Date()) {
  const voucher = await prisma.treasuryVoucher.findFirst({ where: { id, branchId: { in: scope.branchIds } }, select: { createdById: true, createdAt: true } });
  if (!voucher || voucher.createdAt < voucherCutoff(now)) return null;
  try {
    const detail = await voucherDetail(prisma, voucher.createdById, scope, id);
    return { userId: voucher.createdById, data: {
      id: detail.id, branchId: detail.branchId, number: detail.number, type: detail.type, status: detail.status,
      sourceType: detail.sourceType, businessDate: detail.businessDate, amount: detail.amount, currency: detail.currency,
      fromBox: detail.fromBox, toBox: detail.toBox, reason: detail.reason, rejectReason: detail.rejectReason,
      createdById: detail.createdById, createdAt: detail.createdAt.toISOString(),
      confirmedAt: detail.confirmedAt?.toISOString() ?? null, rejectedAt: detail.rejectedAt?.toISOString() ?? null,
    } };
  } catch (error) {
    // The creator can no longer see it on the PC: their phone does not keep it either.
    if (error instanceof NotFoundError || error instanceof AuthenticationError || error instanceof AuthorizationError) return null;
    throw error;
  }
}

/** Cheques a phone keeps besides the open ones: settled in the last this many days. */
export const CHEQUE_DAYS = 90;
export const OPEN_CHEQUE_STATUSES = ['ON_HAND', 'DEPOSITED', 'ISSUED'] as const;
/** Which cheques a snapshot copies: every open cheque, and recent settled ones. The live feed sends every change. */
export const chequeSnapshotWhere = (now = new Date()) => ({ OR: [
  { status: { in: [...OPEN_CHEQUE_STATUSES] } }, { createdAt: { gte: new Date(now.getTime() - CHEQUE_DAYS * 86400000) } },
] });

/**
 * A cheque as the PC's register shows it (`listCheques`), trimmed for the phone.
 * The PC shows the register to administrators only, so the record is sent with
 * minRole ADMIN (see sync-feed.service). Photos stay on the PC: only which sides exist.
 */
export async function loadCheque(id: string, scope: BranchScope) {
  const cheque = await prisma.cheque.findFirst({ where: { id, branchId: { in: scope.branchIds } },
    include: { customer: { select: { id: true, name: true } }, supplier: { select: { id: true, name: true } },
      branch: { select: { name: true } }, createdBy: { select: { fullName: true } }, photos: { select: { side: true } },
      history: { select: { toStatus: true, businessDate: true, reason: true }, orderBy: { changedAt: 'desc' }, take: 1 } } });
  if (!cheque) return null;
  const last = cheque.history[0];
  return {
    id: cheque.id, branchId: cheque.branchId, branchName: cheque.branch.name, direction: cheque.direction,
    number: cheque.number, bankName: cheque.bankName, partyName: cheque.partyName,
    issueDate: prismaDateToBusinessDate(cheque.issueDate), dueDate: prismaDateToBusinessDate(cheque.dueDate),
    amount: cheque.amount.toFixed(2), currency: cheque.currency, status: cheque.status,
    customer: cheque.customer, supplier: cheque.supplier, paymentId: cheque.paymentId, bankBoxId: cheque.bankBoxId,
    photos: { front: cheque.photos.some(photo => photo.side === 'FRONT'), back: cheque.photos.some(photo => photo.side === 'BACK') },
    createdByName: cheque.createdBy.fullName, createdAt: cheque.createdAt.toISOString(),
    lastChange: last ? { status: last.toStatus, businessDate: prismaDateToBusinessDate(last.businessDate), reason: last.reason } : null,
  };
}
