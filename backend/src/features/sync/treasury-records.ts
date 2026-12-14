import { prisma } from '../../lib/prisma';
import { AuthenticationError, AuthorizationError, NotFoundError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { voucherDetail } from '../treasury/treasury-reads';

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
