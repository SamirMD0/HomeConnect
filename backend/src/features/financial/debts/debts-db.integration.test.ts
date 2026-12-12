import { branchFixture } from "../../../test/branch-fixture";
import { DebtStatus, PaymentMethod, Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { describe, expect, it} from 'vitest';
import { prisma } from '../../../lib/prisma';
import {
  FinancialRecordAlreadyPaidError,
  FinancialRecordCancelledError,
  OverpaymentError,
  PaymentIdempotencyConflictError,
} from '../domain/financial-errors';
import { DebtsService } from './debts.service';
import { deleteTreasuryRowsFor } from '../../../test/treasury-cleanup';
const phase3bScope = async () => ({ mode: 'single' as const, branchIds: [await branchFixture(prisma)] });


const runDebtDbTests = process.env.RUN_PHASE4_DEBT_DB_TESTS === '1';
const databaseUrl = process.env.DATABASE_URL ?? '';
const databaseName = databaseUrl.split('/').pop()?.split('?')[0] ?? '';
const isIsolatedPhase4Database = databaseName.includes('phase4');
const describeDebtDb = runDebtDbTests && isIsolatedPhase4Database ? describe : describe.skip;
const accountPassword = 'admin-password';

/**
 * Due dates are relative to today rather than hard-coded.
 *
 * This suite sat skipped behind its RUN_* flag for months. It carried
 * `dueDate: '2026-08-10'` and asserted the debt was UNPAID — correct when it was
 * written, and silently wrong from 2026-08-11 onwards, because a debt past its
 * due date is derived as OVERDUE. The first CI run that actually executed this
 * file failed on exactly that.
 *
 * A relative date cannot rot the same way.
 */
function isoDaysFromToday(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const FUTURE_DUE_DATE = isoDaysFromToday(90);

describeDebtDb('single debt database flow', () => {
  it('creates debt, records payments transactionally, enforces idempotency, and cancels eligible debt', async () => {
    const adminId = randomUUID();
    const customerId = randomUUID();
    const flowDebtIds: string[] = [];
    const paymentIds: string[] = [];

    try {
      await prisma.user.create({
        data: {
          id: adminId,
          username: `phase4_admin_${adminId}`,
          password: await bcrypt.hash(accountPassword, 12),
          fullName: 'Phase 4 Admin',
          role: Role.ADMIN,
        },
      });

      await prisma.customer.create({
        data: { branchId: await branchFixture(prisma),
          id: customerId,
          name: 'Phase 4 Customer',
          phone: `phase4_${customerId}`,
          createdBy: adminId,
        },
      });

      const debt = await DebtsService.createDebt(
        customerId,
        {
          amount: '600.00',
          description: 'Refrigerator',
          dueDate: FUTURE_DUE_DATE,
          notes: null,
        },
        { userId: adminId, role: Role.ADMIN }
      );
      flowDebtIds.push(debt.id);

      expect(debt.originalAmount).toBe('600.00');
      expect(debt.remainingBalance).toBe('600.00');
      expect(debt.status).toBe(DebtStatus.UNPAID);

      const partial = await DebtsService.recordDebtPayment(
        debt.id,
        {
          amount: '200.00',
          paymentDate: '2026-07-24',
          paymentMethod: PaymentMethod.CASH,
          reference: null,
          notes: null,
          idempotencyKey: 'phase4-partial-key',
        },
        { userId: adminId, role: Role.ADMIN }, await phase3bScope()
      );
      paymentIds.push(partial.payments[0].id);

      expect(partial.totalPaid).toBe('200.00');
      expect(partial.remainingBalance).toBe('400.00');
      expect(partial.status).toBe(DebtStatus.PARTIALLY_PAID);
      expect(partial.payments[0].allocations[0]).toMatchObject({
        debtId: debt.id,
        installmentId: null,
        amount: '200.00',
      });

      await expect(
        DebtsService.recordDebtPayment(
          debt.id,
          {
            amount: '401.00',
            paymentDate: '2026-07-24',
            paymentMethod: PaymentMethod.CASH,
            reference: null,
            notes: null,
            idempotencyKey: 'phase4-overpay-key',
          },
          { userId: adminId, role: Role.ADMIN }, await phase3bScope()
        )
      ).rejects.toThrow(OverpaymentError);

      const retry = await DebtsService.recordDebtPayment(
        debt.id,
        {
          amount: '200.00',
          paymentDate: '2026-07-24',
          paymentMethod: PaymentMethod.CASH,
          reference: null,
          notes: null,
          idempotencyKey: 'phase4-partial-key',
        },
        { userId: adminId, role: Role.ADMIN }, await phase3bScope()
      );
      expect(retry.payments).toHaveLength(1);

      await expect(
        DebtsService.recordDebtPayment(
          debt.id,
          {
            amount: '201.00',
            paymentDate: '2026-07-24',
            paymentMethod: PaymentMethod.CASH,
            reference: null,
            notes: null,
            idempotencyKey: 'phase4-partial-key',
          },
          { userId: adminId, role: Role.ADMIN }, await phase3bScope()
        )
      ).rejects.toThrow(PaymentIdempotencyConflictError);

      const paid = await DebtsService.recordDebtPayment(
        debt.id,
        {
          amount: '400.00',
          paymentDate: '2026-07-24',
          paymentMethod: PaymentMethod.CASH,
          reference: null,
          notes: null,
          idempotencyKey: 'phase4-final-key',
        },
        { userId: adminId, role: Role.ADMIN }, await phase3bScope()
      );
      paymentIds.push(paid.payments.find((payment) => payment.id !== paymentIds[0])?.id ?? '');

      expect(paid.totalPaid).toBe('600.00');
      expect(paid.remainingBalance).toBe('0.00');
      expect(paid.status).toBe(DebtStatus.PAID);

      await expect(
        DebtsService.recordDebtPayment(
          debt.id,
          {
            amount: '1.00',
            paymentDate: '2026-07-24',
            paymentMethod: PaymentMethod.CASH,
            reference: null,
            notes: null,
            idempotencyKey: 'phase4-after-paid-key',
          },
          { userId: adminId, role: Role.ADMIN }, await phase3bScope()
        )
      ).rejects.toThrow(FinancialRecordAlreadyPaidError);

      const cancelDebt = await DebtsService.createDebt(
        customerId,
        {
          amount: '50.00',
          description: 'Cancelled eligible debt',
          dueDate: FUTURE_DUE_DATE,
          notes: null,
        },
        { userId: adminId, role: Role.ADMIN }
      );
      flowDebtIds.push(cancelDebt.id);

      const cancelled = await DebtsService.cancelDebt(
        cancelDebt.id,
        { reason: 'Customer returned product', accountPassword },
        { userId: adminId, role: Role.ADMIN }
      );

      expect(cancelled.status).toBe(DebtStatus.CANCELLED);
      expect(cancelled.cancellation?.reason).toBe('Customer returned product');

      await expect(
        DebtsService.recordDebtPayment(
          cancelDebt.id,
          {
            amount: '1.00',
            paymentDate: '2026-07-24',
            paymentMethod: PaymentMethod.CASH,
            reference: null,
            notes: null,
            idempotencyKey: 'phase4-cancelled-payment-key',
          },
          { userId: adminId, role: Role.ADMIN }, await phase3bScope()
        )
      ).rejects.toThrow(FinancialRecordCancelledError);
    } finally {
      await prisma.paymentAllocation.deleteMany({
        where: {
          OR: [
            { debtId: { in: flowDebtIds } },
            { paymentId: { in: paymentIds.filter(Boolean) } },
          ],
        },
      });
      await prisma.payment.deleteMany({
        where: {
          OR: [
            { id: { in: paymentIds.filter(Boolean) } },
            { customerId },
          ],
        },
      });
      await prisma.debt.deleteMany({ where: { id: { in: flowDebtIds } } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await deleteTreasuryRowsFor(prisma, { userIds: [adminId] });
      await prisma.user.deleteMany({ where: { id: adminId } });
      await prisma.$disconnect();
    }
  }, 30000);
});
