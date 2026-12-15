import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

export const treasuryDbEnabled = process.env.RUN_TREASURY_DB_TESTS === '1';

export function assertTreasuryTestDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname)
    || !['/homeconnect_test_phase3a', '/homeconnect_test_phase3b', '/homeconnect_ci_phase4_phase5_phase6'].includes(url.pathname)) {
    throw new Error('Treasury tests require an owned Phase 3A/3B or isolated CI database');
  }
}

/** Every row belongs to fresh, unique branches/users; cleanup never touches a shared branch. */
export async function treasuryFixture() {
  assertTreasuryTestDatabase();
  const db = new PrismaClient();
  const suffix = randomUUID();
  const data = await db.$transaction(async tx => {
    const admin = await tx.user.create({ data: { username: `treasury_admin_${suffix}`, fullName: 'Treasury admin', password: 'unused synthetic account', role: 'ADMIN' } });
    const employee = await tx.user.create({ data: { username: `treasury_employee_${suffix}`, fullName: 'Treasury employee', password: 'unused synthetic account', role: 'EMPLOYEE' } });
    const accountant = await tx.user.create({ data: { username: `treasury_accountant_${suffix}`, fullName: 'Treasury accountant', password: 'unused synthetic account', role: 'ACCOUNTANT' } });
    const branch = await tx.branch.create({ data: { code: `TR_${suffix}`, name: `Treasury ${suffix}`, createdById: admin.id } });
    const foreignBranch = await tx.branch.create({ data: { code: `TF_${suffix}`, name: `Other ${suffix}`, createdById: admin.id } });
    await tx.userBranchAccess.createMany({ data: [employee, accountant].map(user => ({ userId: user.id, branchId: branch.id, grantedById: admin.id })) });
    const cashUsd = await tx.cashBox.create({ data: { branchId: branch.id, name: 'Cash USD', kind: 'BRANCH_CASH', currency: 'USD' } });
    const cashLbp = await tx.cashBox.create({ data: { branchId: branch.id, name: 'Cash LBP', kind: 'BRANCH_CASH', currency: 'LBP' } });
    const bankUsd = await tx.cashBox.create({ data: { branchId: branch.id, name: 'Bank USD', kind: 'BANK', currency: 'USD' } });
    return { admin, employee, accountant, branch, foreignBranch, cashUsd, cashLbp, bankUsd };
  }, { timeout: 60000 });
  const branchIds = [data.branch.id, data.foreignBranch.id];
  const userIds = [data.admin.id, data.employee.id, data.accountant.id];
  return {
    db, ...data, ownedBranchIds: branchIds, scope: { mode: 'single' as const, branchIds: [data.branch.id] },
    async close() {
      try {
        await db.$transaction(async tx => {
          await tx.customerAdvanceApplication.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.customerAdvanceRefund.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.customerAdvance.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.chequePhoto.deleteMany({ where: { cheque: { branchId: { in: branchIds } } } });
          await tx.chequeStatusChange.deleteMany({ where: { cheque: { branchId: { in: branchIds } } } });
          await tx.cheque.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.currencyExchange.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.expensePhoto.deleteMany({ where: { expense: { branchId: { in: branchIds } } } });
          await tx.expense.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.treasuryDailyClose.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.staffShortageWriteOff.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.staffShortage.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.treasuryEntry.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.treasuryVoucher.deleteMany({ where: { branchId: { in: branchIds }, type: 'REVERSAL' } });
          await tx.treasuryVoucher.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.cashBoxKeeper.deleteMany({ where: { box: { branchId: { in: branchIds } } } });
          await tx.cashBox.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.treasurySequence.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.paymentAllocation.deleteMany({ where: { payment: { branchId: { in: branchIds } } } });
          await tx.financialCorrectionAudit.deleteMany({ where: { customer: { branchId: { in: branchIds } } } });
          await tx.payment.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.salesAudit.deleteMany({ where: { salesOrder: { branchId: { in: branchIds } } } });
          await tx.salesReturnRequest.deleteMany({ where: { salesOrder: { branchId: { in: branchIds } } } });
          await tx.cashRefund.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.salesReturnReceivableAllocation.deleteMany({ where: { salesReturn: { branchId: { in: branchIds } } } });
          await tx.salesReturnItem.deleteMany({ where: { salesReturn: { branchId: { in: branchIds } } } });
          await tx.salesReturn.deleteMany({ where: { branchId: { in: branchIds }, reversesReturnId: { not: null } } });
          await tx.salesReturn.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.salesOrder.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.prepaidPurchase.deleteMany({ where: { debt: { branchId: { in: branchIds } } } });
          await tx.installment.deleteMany({ where: { installmentPlan: { branchId: { in: branchIds } } } });
          await tx.installmentPlan.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.debt.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.customer.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.supplierAudit.deleteMany({ where: { supplier: { branchId: { in: branchIds } } } });
          await tx.supplierPurchaseLine.deleteMany({ where: { supplierTransaction: { branchId: { in: branchIds } } } });
          await tx.supplierTransaction.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.supplier.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.adminVerificationLog.deleteMany({ where: { userId: { in: userIds } } });
          await tx.activityLog.deleteMany({ where: { userId: { in: userIds } } });
          await tx.userBranchAccess.deleteMany({ where: { branchId: { in: branchIds } } });
          await tx.branch.deleteMany({ where: { id: { in: branchIds } } });
          await tx.user.deleteMany({ where: { id: { in: userIds } } });
        }, { timeout: 60000 });
      } finally { await db.$disconnect(); }
    },
  };
}

export type TreasuryFixture = Awaited<ReturnType<typeof treasuryFixture>>;
