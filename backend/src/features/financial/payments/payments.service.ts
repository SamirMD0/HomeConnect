import { settlementCredits } from '../domain/settlement-credits';
import { TreasuryService } from '../../treasury/treasury.service';
import { treasuryWriteBranch, treasuryAdmin } from '../../treasury/treasury-policy';
import { CollectionsService } from '../collections/collections.service';
import { writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import {
  Currency,
  Prisma,
  DebtKind,
  DebtStatus,
  FinancialCorrectionAction,
  FinancialCorrectionRecordType,
  InstallmentPlanStatus,
  InstallmentStatus,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import { assertFinancialAdmin } from '../authorization/financial-policy';
import { writeFinancialCorrectionAudit } from '../corrections/correction-audit';
import {
  assertCanVoidPayment,
  assertPositiveMoney,
  businessDateToPrisma,
  calculateDebtBalance,
  calculateInstallmentBalance,
  determineDebtStatus,
  determineInstallmentPlanStatus,
  determineInstallmentStatus,
  isPaymentAllocationVoided,
  moneyToApiString,
  parseBusinessDate,
  planDebtPaymentAllocation,
  planInstallmentPaymentAllocations,
  prismaDateToBusinessDate,
  runFinancialTransaction,
  sumMoney,
  toBaseAmount,
  todayInBusinessTimezone,
} from '../index';
import { DebtsRepository } from '../debts/debts.repository';
import { InstallmentPlansRepository } from '../installment-plans/installment-plans.repository';
import { FinancialTransactionClient } from '../infrastructure/transaction';
import { CorrectPaymentInput, ReallocatePaymentInput, VoidPaymentInput } from './payments.validator';
import { PaymentsRepository, PaymentReceiptRecord, PaymentWithDetails } from './payments.repository';
import { convertPaymentAllocation, splitPaymentAmounts } from '../domain/currency-allocation';
import { ExchangeRatesService } from '../exchange-rates/exchange-rates.service';

interface AuthenticatedUser {
  userId: string;
  role: string;
}

interface PaymentCorrectionResult {
  paymentId: string;
  customerId: string | null;
  action: FinancialCorrectionAction;
  replacementPaymentId: string | null;
  voidedAt: string | null;
}

export interface PaymentReceiptView {
  branchId: string;
  id: string;
  customer: { id: string; name: string; phone: string; address: string | null } | null;
  sourceSalesOrder?: { id: string; orderNumber: string } | null;
  sourceSnapshot?: Prisma.JsonValue | null;
  totalAmount: string;
  currency: Currency;
  exchangeRate: string;
  baseAmount: string;
  paymentDate: string;
  paymentMethod: PaymentReceiptRecord['paymentMethod'];
  reference: string | null;
  notes: string | null;
  createdAt: string;
  receivedBy: { id: string; name: string; username: string };
  allocations: Array<{
    id: string;
    targetType: 'DEBT' | 'INSTALLMENT';
    targetId: string;
    obligationId: string;
    description: string;
    amount: string;
    currency: Currency;
    paymentAmount: string;
    paymentCurrency: Currency;
    exchangeRate: string;
  }>;
  remainingBalances: Array<{
    obligationType: 'DEBT' | 'INSTALLMENT_PLAN';
    obligationId: string;
    description: string;
    amount: string;
    currency: Currency;
  }>;
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: { id: string; name: string; username: string } | null;
}

export class PaymentsService {
  private static assertPaymentNotUsedForReturn(payment: PaymentWithDetails) {
    if (payment.allocations.some((allocation) =>
      (allocation.debt?.returnAllocations?.length ?? 0) > 0
      || allocation.installment?.installmentPlan?.installments?.some((installment) => installment.returnAllocations.length > 0))) {
      throw new ValidationError('Payments used to settle a returned sale cannot be corrected independently of its return');
    }
  }

  static async getReceipt(paymentId: string): Promise<PaymentReceiptView> {
    const payment = await PaymentsRepository.findPaymentReceipt(paymentId);
    if (!payment) throw new NotFoundError('Payment not found');

    const selectedAllocations = this.receiptAllocations(payment);
    const cutoff = selectedAllocations.reduce(
      (latest, allocation) => allocation.createdAt > latest ? allocation.createdAt : latest,
      payment.createdAt
    );
    const remainingBalances = new Map<string, PaymentReceiptView['remainingBalances'][number]>();

    for (const allocation of selectedAllocations) {
      if (allocation.debt) {
        const paidAtReceipt = sumMoney(allocation.debt.paymentAllocations
          .filter((candidate) => this.wasAllocationActiveAt(candidate, cutoff))
          .map((candidate) => candidate.amount));
        const creditedAtReceipt = sumMoney(settlementCredits(allocation.debt).filter((credit) => credit.createdAt <= cutoff).map((credit) => credit.amount));
        remainingBalances.set(`DEBT:${allocation.debt.id}`, {
          obligationType: 'DEBT',
          obligationId: allocation.debt.id,
          description: allocation.debt.description,
          amount: moneyToApiString(Decimal.max(new Decimal(0), allocation.debt.originalAmount.minus(paidAtReceipt).minus(creditedAtReceipt)), allocation.debt.currency),
          currency: allocation.debt.currency,
        });
      } else if (allocation.installment) {
        const plan = allocation.installment.installmentPlan;
        const paidAtReceipt = sumMoney(plan.installments.flatMap((installment) => installment.paymentAllocations)
          .filter((candidate) => this.wasAllocationActiveAt(candidate, cutoff))
          .map((candidate) => candidate.amount));
        const creditedAtReceipt = sumMoney(plan.installments.flatMap((installment) => installment.returnAllocations ?? []).filter((credit) => credit.createdAt <= cutoff).map((credit) => credit.amount));
        remainingBalances.set(`INSTALLMENT_PLAN:${plan.id}`, {
          obligationType: 'INSTALLMENT_PLAN',
          obligationId: plan.id,
          description: plan.description,
          amount: moneyToApiString(Decimal.max(new Decimal(0), plan.totalAmount.minus(paidAtReceipt).minus(creditedAtReceipt)), plan.currency),
          currency: plan.currency,
        });
      }
    }

    return {
      id: payment.id,
      branchId: payment.branchId,
      customer: payment.customer,
      sourceSalesOrder: payment.salesOrder ?? null,
      sourceSnapshot: payment.sourceSnapshot ?? null,
      totalAmount: moneyToApiString(payment.totalAmount, payment.currency),
      currency: payment.currency,
      exchangeRate: payment.exchangeRate.toFixed(6),
      baseAmount: moneyToApiString(payment.baseAmount, Currency.USD),
      paymentDate: prismaDateToBusinessDate(payment.paymentDate),
      paymentMethod: payment.paymentMethod,
      reference: payment.reference,
      notes: payment.notes,
      createdAt: payment.createdAt.toISOString(),
      receivedBy: this.toReceiptUser(payment.createdBy),
      allocations: selectedAllocations.map((allocation) => {
        if (allocation.debt) {
          return {
            id: allocation.id,
            targetType: 'DEBT' as const,
            targetId: allocation.debt.id,
            obligationId: allocation.debt.id,
            description: allocation.debt.description,
            amount: moneyToApiString(allocation.amount, allocation.debt.currency),
            currency: allocation.debt.currency,
            paymentAmount: moneyToApiString(allocation.paymentAmount, payment.currency),
            paymentCurrency: payment.currency,
            exchangeRate: allocation.exchangeRate.toFixed(6),
          };
        }
        const installment = allocation.installment!;
        const plan = installment.installmentPlan;
        return {
          id: allocation.id,
          targetType: 'INSTALLMENT' as const,
          targetId: installment.id,
          obligationId: plan.id,
          description: `${plan.description} — installment ${installment.installmentNumber}`,
          amount: moneyToApiString(allocation.amount, plan.currency),
          currency: plan.currency,
          paymentAmount: moneyToApiString(allocation.paymentAmount, payment.currency),
          paymentCurrency: payment.currency,
          exchangeRate: allocation.exchangeRate.toFixed(6),
        };
      }),
      remainingBalances: [...remainingBalances.values()],
      voidedAt: payment.voidedAt?.toISOString() ?? null,
      voidReason: payment.voidReason,
      voidedBy: payment.voidedBy ? this.toReceiptUser(payment.voidedBy) : null,
    };
  }

  static async voidPayment(
    paymentId: string,
    input: VoidPaymentInput,
    user: AuthenticatedUser, scope: BranchScope,
    options: { tx?: FinancialTransactionClient; chequeId?: string } = {}
  ): Promise<PaymentCorrectionResult> {
    treasuryWriteBranch(scope);
    await assertRecordInScope('payment', paymentId, scope, options.tx);
    assertFinancialAdmin(user);

    const correctingUser = options.tx ? await options.tx.user.findUnique({ where: { id: user.userId }, select: { id: true, fullName: true, username: true } })
      : await PaymentsRepository.findUserIdentity(user.userId);
    if (!correctingUser) {
      throw new NotFoundError('Correcting user not found');
    }

    const perform = async (tx: FinancialTransactionClient) => {
      const payment = await PaymentsRepository.findPaymentById(paymentId, tx);
      if (!payment) {
        throw new NotFoundError('Payment not found');
      }
      await assertPaymentReferencesInScope(payment, scope, tx);
      await treasuryAdmin(tx, user.userId, 'CORRECT_CUSTOMER_PAYMENT', payment.id);
      const cheque = await tx.cheque.findUnique({ where: { paymentId: payment.id } });
      if (options.chequeId) {
        if (!cheque || cheque.id !== options.chequeId || !['BOUNCED', 'RETURNED_TO_CUSTOMER'].includes(cheque.status)) throw new ValidationError('Use the cheque register to reverse a received cheque');
      } else if (cheque) throw new ValidationError('Use the cheque register to bounce or return this payment');
      if (!options.chequeId) this.assertPaymentNotUsedForReturn(payment);
      if (payment.salesOrderId) throw new ValidationError('Counter receipts require an audited sale correction; standalone void is not supported');

      assertCanVoidPayment({
        isVoided: Boolean(payment.voidedAt),
        reason: input.reason,
        voidedById: user.userId,
      });

      const beforeValues = this.toPaymentAuditValues(payment);
      const affected = this.getAffectedTargets(payment);
      if (payment.advance) {
        const { voidAdvanceApplications } = await import('../../treasury/customer-advances.js');
        const advanceTargets = await voidAdvanceApplications(tx, payment.id, user.userId, input.reason);
        affected.debtIds = [...new Set([...affected.debtIds, ...advanceTargets.debtIds])].sort();
        affected.planIds = [...new Set([...affected.planIds, ...advanceTargets.planIds])].sort();
      }
      const voidedAt = new Date();
      await TreasuryService.reverseSource(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, branchId: payment.branchId, userId: user.userId, reason: input.reason, boxId: input.treasuryBoxId, excluded: Boolean(payment.treasuryExcludedReason) });
      const voidedPayment = await PaymentsRepository.voidPayment(tx, paymentId, {
        voidedAt,
        voidedById: user.userId,
        voidReason: input.reason,
      });

      await PaymentsRepository.voidAllocationsForPayment(tx, paymentId, {
        voidedAt,
        voidedById: user.userId,
      });
      await this.recomputeAffectedStatuses(tx, affected, null);
      const refreshedVoidedPayment = await PaymentsRepository.findPaymentById(paymentId, tx);

      const audit = await writeFinancialCorrectionAudit(
        {
          recordType: FinancialCorrectionRecordType.PAYMENT,
          recordId: paymentId,
          customerId: payment.customerId,
          action: FinancialCorrectionAction.VOID_PAYMENT,
          correctedById: correctingUser.id,
          correctedByName: correctingUser.fullName,
          correctedByUsername: correctingUser.username,
          reason: input.reason,
          beforeValues,
          afterValues: this.toPaymentAuditValues(refreshedVoidedPayment ?? voidedPayment),
          affectedTotals: this.toAffectedTotals(affected),
          sourceScreen: input.sourceScreen,
        },
        tx
      );

      await PaymentsRepository.linkAllocationsToCorrection(tx, paymentId, audit.id);

      return {
        paymentId,
        customerId: payment.customerId,
        action: FinancialCorrectionAction.VOID_PAYMENT,
        replacementPaymentId: null,
        voidedAt: voidedAt.toISOString(),
      };
    };
    const result = options.tx ? await perform(options.tx) : await runFinancialTransaction(perform);
    if (!options.tx) await CollectionsService.refreshAfterPayment(scope);
    return result;
  }

  static async correctPayment(
    paymentId: string,
    input: CorrectPaymentInput,
    user: AuthenticatedUser, scope: BranchScope
  ): Promise<PaymentCorrectionResult> {
    treasuryWriteBranch(scope);
    await assertRecordInScope('payment', paymentId, scope);
    assertFinancialAdmin(user);

    const correctingUser = await PaymentsRepository.findUserIdentity(user.userId);
    if (!correctingUser) {
      throw new NotFoundError('Correcting user not found');
    }

    const correctedAmountInput = input.amount ?? null;
    const paymentDate = parseBusinessDate(input.paymentDate);

    const result = await runFinancialTransaction(async (tx) => {
      const payment = await PaymentsRepository.findPaymentById(paymentId, tx);
      if (!payment) {
        throw new NotFoundError('Payment not found');
      }
      await assertPaymentReferencesInScope(payment, scope, tx);
      await treasuryAdmin(tx, user.userId, 'CORRECT_CUSTOMER_PAYMENT', payment.id);
      if (payment.voidedAt) {
        throw new ValidationError('Voided payments cannot be corrected');
      }
      if (payment.advance) throw new ValidationError('Advance receipts are corrected by voiding and recording a new receipt, or by refunding unused money');
      if (await tx.cheque.findUnique({ where: { paymentId: payment.id } }) || (input.paymentMethod === 'CHECK' && payment.paymentMethod !== 'CHECK')) {
        throw new ValidationError('Use the cheque register to return or bounce a cheque, then record a new payment');
      }
      this.assertPaymentNotUsedForReturn(payment);
      if (payment.salesOrderId) throw new ValidationError('Counter receipt snapshots cannot be rewritten by a standalone payment correction');
      const correctedAmount = correctedAmountInput
        ? assertPositiveMoney(correctedAmountInput, payment.currency ?? Currency.USD)
        : null;

      if (correctedAmount && !correctedAmount.equals(payment.totalAmount)) {
        return this.reissuePayment(tx, payment, correctedAmount, input, correctingUser, user.userId);
      }

      const beforeValues = this.toPaymentAuditValues(payment);
      await TreasuryService.reverseSource(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, branchId: payment.branchId, userId: user.userId, reason: input.reason, boxId: input.reversalBoxId, excluded: Boolean(payment.treasuryExcludedReason) });
      const updatedPayment = await PaymentsRepository.updatePaymentDetails(tx, paymentId, {
        paymentDate: businessDateToPrisma(paymentDate),
        treasuryRevision: (payment.treasuryRevision ?? 0) + 1,
        paymentMethod: input.paymentMethod,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
      });
      await TreasuryService.receivePayment(tx, updatedPayment, { boxId: input.treasuryBoxId, enforceStaffDate: false, correctingUserId: user.userId });
      const paymentDateChanged = prismaDateToBusinessDate(payment.paymentDate) !== paymentDate;

      await writeFinancialCorrectionAudit(
        {
          recordType: FinancialCorrectionRecordType.PAYMENT,
          recordId: paymentId,
          customerId: payment.customerId,
          action: paymentDateChanged
            ? FinancialCorrectionAction.CORRECT_DATE
            : FinancialCorrectionAction.CORRECT_DETAILS,
          correctedById: correctingUser.id,
          correctedByName: correctingUser.fullName,
          correctedByUsername: correctingUser.username,
          reason: input.reason,
          beforeValues,
          afterValues: this.toPaymentAuditValues(updatedPayment),
          sourceScreen: input.sourceScreen,
        },
        tx
      );

      return {
        paymentId,
        customerId: payment.customerId,
        action: paymentDateChanged
          ? FinancialCorrectionAction.CORRECT_DATE
          : FinancialCorrectionAction.CORRECT_DETAILS,
        replacementPaymentId: null,
        voidedAt: null,
      };
    });
    await CollectionsService.refreshAfterPayment(scope);
    return result;
  }

  static async reallocatePayment(
    paymentId: string,
    input: ReallocatePaymentInput,
    user: AuthenticatedUser, scope: BranchScope
  ): Promise<PaymentCorrectionResult> {
    treasuryWriteBranch(scope);
    await assertRecordInScope('payment', paymentId, scope);
    for (const allocation of input.allocations) {
      await assertRecordInScope('installment', allocation.installmentId, scope);
    }
    assertFinancialAdmin(user);

    const correctingUser = await PaymentsRepository.findUserIdentity(user.userId);
    if (!correctingUser) {
      throw new NotFoundError('Correcting user not found');
    }

    const requestedAllocations = input.allocations.map((allocation) => ({
      installmentId: allocation.installmentId,
      amount: assertPositiveMoney(allocation.amount),
    }));
    const requestedTotal = sumMoney(requestedAllocations.map((allocation) => allocation.amount));

    return runFinancialTransaction(async (tx) => {
      const payment = await PaymentsRepository.findPaymentById(paymentId, tx);
      if (!payment) {
        throw new NotFoundError('Payment not found');
      }
      await assertPaymentReferencesInScope(payment, scope, tx);
      await treasuryAdmin(tx, user.userId, 'CORRECT_CUSTOMER_PAYMENT', payment.id);
      if (payment.voidedAt) {
        throw new ValidationError('Voided payments cannot be reallocated');
      }
      if (payment.advance) throw new ValidationError('A payment with an advance cannot be manually reallocated');
      this.assertPaymentNotUsedForReturn(payment);
      if (payment.salesOrderId) throw new ValidationError('Counter cash is not an allocation against unrelated customer debt');
      if (payment.allocations.some((allocation) =>
        !(allocation.exchangeRate ?? new Decimal(1)).equals(1)
        || !(allocation.paymentAmount ?? allocation.amount).equals(allocation.amount))) {
        throw new ValidationError('Cross-currency payment allocations cannot be manually reallocated');
      }
      if (!requestedTotal.equals(payment.totalAmount)) {
        throw new ValidationError('Replacement allocations must equal the payment total');
      }

      const affectedBefore = this.getAffectedTargets(payment);
      if (affectedBefore.debtIds.length > 0 || affectedBefore.planIds.length !== 1) {
        throw new ValidationError('Reallocation is only supported for one installment-plan payment');
      }
      const planId = affectedBefore.planIds[0];
      const targetInstallments = await PaymentsRepository.findInstallmentsByIds(
        tx,
        requestedAllocations.map((allocation) => allocation.installmentId)
      );
      this.assertValidReallocationTargets({
        payment,
        planId,
        requestedAllocations,
        targetInstallments,
      });

      const beforeValues = this.toPaymentAuditValues(payment);
      const voidedAt = new Date();
      await PaymentsRepository.voidAllocationsForPayment(tx, paymentId, {
        voidedAt,
        voidedById: user.userId,
      });

      const refreshedTargets = await PaymentsRepository.findInstallmentsByIds(
        tx,
        requestedAllocations.map((allocation) => allocation.installmentId)
      );
      this.assertNoInstallmentOverAllocation(requestedAllocations, refreshedTargets);

      await PaymentsRepository.createInstallmentAllocations(
        tx,
        requestedAllocations.map((allocation) => ({
          paymentId,
          installmentId: allocation.installmentId,
          amount: allocation.amount,
        }))
      );

      const affected = {
        debtIds: [],
        planIds: [planId],
      };
      await this.recomputeAffectedStatuses(tx, affected, prismaDateToBusinessDate(payment.paymentDate));

      const refreshedPayment = await PaymentsRepository.findPaymentById(paymentId, tx);
      if (!refreshedPayment) {
        throw new NotFoundError('Payment not found');
      }

      const audit = await writeFinancialCorrectionAudit(
        {
          recordType: FinancialCorrectionRecordType.PAYMENT_ALLOCATION,
          recordId: paymentId,
          customerId: payment.customerId,
          action: FinancialCorrectionAction.REALLOCATE_PAYMENT,
          correctedById: correctingUser.id,
          correctedByName: correctingUser.fullName,
          correctedByUsername: correctingUser.username,
          reason: input.reason,
          beforeValues,
          afterValues: this.toPaymentAuditValues(refreshedPayment),
          affectedTotals: this.toAffectedTotals(affected),
          sourceScreen: input.sourceScreen,
        },
        tx
      );

      await PaymentsRepository.linkAllocationsToCorrection(tx, paymentId, audit.id);

      return {
        paymentId,
        customerId: payment.customerId,
        action: FinancialCorrectionAction.REALLOCATE_PAYMENT,
        replacementPaymentId: null,
        voidedAt: null,
      };
    });
  }

  private static async reissuePayment(
    tx: FinancialTransactionClient,
    payment: PaymentWithDetails,
    correctedAmount: Decimal,
    input: CorrectPaymentInput,
    correctingUser: { id: string; fullName: string; username: string },
    correctedById: string
  ): Promise<PaymentCorrectionResult> {
    const affected = this.getAffectedTargets(payment);
    const paymentDate = parseBusinessDate(input.paymentDate);
    const paymentCurrency = payment.currency ?? Currency.USD;
    const effectiveAt = businessDateToPrisma(paymentDate);
    const paymentExchangeRate = await ExchangeRatesService.snapshotFor(paymentCurrency, effectiveAt, tx);
    const beforeValues = this.toPaymentAuditValues(payment);
    const voidedAt = new Date();

    assertCanVoidPayment({
      isVoided: Boolean(payment.voidedAt),
      reason: input.reason,
      voidedById: correctedById,
    });

    await TreasuryService.reverseSource(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, branchId: payment.branchId, userId: correctedById, reason: input.reason, boxId: input.reversalBoxId, excluded: Boolean(payment.treasuryExcludedReason) });
    await PaymentsRepository.voidPayment(tx, payment.id, {
      voidedAt,
      voidedById: correctedById,
      voidReason: input.reason,
    });
    await PaymentsRepository.voidAllocationsForPayment(tx, payment.id, {
      voidedAt,
      voidedById: correctedById,
    });
    await this.recomputeAffectedStatuses(tx, affected, null);

    const replacement = await PaymentsRepository.createReplacementPayment(tx, {
      customerId: requireNamedPaymentCustomer(payment),
      totalAmount: correctedAmount,
      currency: paymentCurrency,
      exchangeRate: paymentExchangeRate,
      baseAmount: toBaseAmount(
        correctedAmount,
        paymentCurrency,
        paymentExchangeRate,
        Decimal.ROUND_HALF_UP
      ),
      paymentDate: businessDateToPrisma(paymentDate),
      paymentMethod: input.paymentMethod,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      createdById: correctedById,
      treasuryExcludedReason: payment.treasuryExcludedReason,
    });

    await TreasuryService.receivePayment(tx, replacement, { boxId: input.treasuryBoxId, enforceStaffDate: false, correctingUserId: correctedById,
      legacyBankChequeSourceId: payment.paymentMethod === 'CHECK' && input.paymentMethod === 'CHECK' ? payment.id : undefined });

    if (affected.debtIds.length === 1 && affected.planIds.length === 0) {
      const debtId = affected.debtIds[0];
      const debt = await DebtsRepository.findDebtById(debtId, tx);
      if (!debt) {
        throw new NotFoundError('Debt not found for replacement payment');
      }
      const obligationCurrency = debt.currency ?? Currency.USD;
      const allocationExchangeRate = obligationCurrency === paymentCurrency
        ? new Decimal(1)
        : await ExchangeRatesService.snapshotFor(Currency.LBP, effectiveAt, tx);
      const converted = convertPaymentAllocation({
        paymentAmount: correctedAmount,
        paymentCurrency,
        obligationCurrency,
        exchangeRate: allocationExchangeRate,
      });
      const balance = calculateDebtBalance({
        originalAmount: debt.originalAmount,
        credits: settlementCredits(debt).map((allocation) => ({ amount: allocation.amount })),
        allocations: debt.paymentAllocations.map((allocation) => ({
          amount: allocation.amount,
          isVoided: isPaymentAllocationVoided(allocation),
        })),
      });
      const allocation = planDebtPaymentAllocation({
        debtId,
        paymentAmount: converted.amount,
        remainingBalance: balance.remainingBalance,
        status: debt.status,
      });
      await PaymentsRepository.createDebtAllocation(tx, {
        paymentId: replacement.id,
        debtId,
        amount: allocation.amount,
        paymentAmount: correctedAmount,
        exchangeRate: allocationExchangeRate,
      });
    } else if (affected.planIds.length === 1 && affected.debtIds.length === 0) {
      const planId = affected.planIds[0];
      const plan = await InstallmentPlansRepository.findPlanById(planId, tx);
      if (!plan) {
        throw new NotFoundError('Installment plan not found for replacement payment');
      }
      const obligationCurrency = plan.currency ?? Currency.USD;
      const allocationExchangeRate = obligationCurrency === paymentCurrency
        ? new Decimal(1)
        : await ExchangeRatesService.snapshotFor(Currency.LBP, effectiveAt, tx);
      const converted = convertPaymentAllocation({
        paymentAmount: correctedAmount,
        paymentCurrency,
        obligationCurrency,
        exchangeRate: allocationExchangeRate,
      });
      const allocations = planInstallmentPaymentAllocations({
        paymentAmount: converted.amount,
        installments: plan.installments.map((installment) => {
          const balance = calculateInstallmentBalance({
            amountDue: installment.amountDue,
            credits: settlementCredits(installment).map((allocation) => ({ amount: allocation.amount })),
            allocations: installment.paymentAllocations.map((allocation) => ({
              amount: allocation.amount,
              isVoided: isPaymentAllocationVoided(allocation),
            })),
          });
          return {
            id: installment.id,
            dueDate: prismaDateToBusinessDate(installment.dueDate),
            installmentNumber: installment.installmentNumber,
            amountDue: installment.amountDue,
            amountPaid: balance.totalPaid,
            status: installment.status,
          };
        }),
      });
      const paymentSideAmounts = splitPaymentAmounts({
        obligationAmounts: allocations.map((allocation) => allocation.amount),
        totalPaymentAmount: correctedAmount,
        paymentCurrency,
        obligationCurrency,
        exchangeRate: allocationExchangeRate,
      });
      await PaymentsRepository.createInstallmentAllocations(
        tx,
        allocations.map((allocation, index) => ({
          paymentId: replacement.id,
          installmentId: allocation.installmentId,
          amount: allocation.amount,
          paymentAmount: paymentSideAmounts[index],
          exchangeRate: allocationExchangeRate,
        }))
      );
    } else {
      throw new ValidationError('Amount correction is only supported for single debt or single installment-plan payments');
    }

    await this.recomputeAffectedStatuses(tx, affected, paymentDate);
    const replacementWithAllocations = await PaymentsRepository.findPaymentById(replacement.id, tx);
    if (!replacementWithAllocations) {
      throw new NotFoundError('Replacement payment not found');
    }

    const audit = await writeFinancialCorrectionAudit(
      {
        recordType: FinancialCorrectionRecordType.PAYMENT,
        recordId: payment.id,
        customerId: payment.customerId,
        action: FinancialCorrectionAction.REISSUE_PAYMENT,
        correctedById: correctingUser.id,
        correctedByName: correctingUser.fullName,
        correctedByUsername: correctingUser.username,
        reason: input.reason,
        beforeValues,
        afterValues: {
          ...this.toPaymentAuditValues(replacementWithAllocations),
          replacedPaymentId: payment.id,
        },
        affectedTotals: this.toAffectedTotals(affected),
        sourceScreen: input.sourceScreen,
      },
      tx
    );

    await PaymentsRepository.linkAllocationsToCorrection(tx, payment.id, audit.id);
    await PaymentsRepository.linkAllocationsToCorrection(tx, replacement.id, audit.id);

    return {
      paymentId: payment.id,
      customerId: payment.customerId,
      action: FinancialCorrectionAction.REISSUE_PAYMENT,
      replacementPaymentId: replacement.id,
      voidedAt: voidedAt.toISOString(),
    };
  }

  private static assertValidReallocationTargets(input: {
    payment: PaymentWithDetails;
    planId: string;
    requestedAllocations: Array<{ installmentId: string; amount: Decimal }>;
    targetInstallments: Awaited<ReturnType<typeof PaymentsRepository.findInstallmentsByIds>>;
  }) {
    if (input.targetInstallments.length !== input.requestedAllocations.length) {
      throw new ValidationError('One or more target installments were not found');
    }

    const requestedIds = new Set(input.requestedAllocations.map((allocation) => allocation.installmentId));
    for (const installment of input.targetInstallments) {
      if (!requestedIds.has(installment.id)) {
        throw new ValidationError('Unexpected target installment was loaded');
      }
      if (installment.installmentPlanId !== input.planId) {
        throw new ValidationError('All target installments must belong to the original installment plan');
      }
      if (installment.installmentPlan.customerId !== input.payment.customerId) {
        throw new ValidationError('Target installments must belong to the same customer as the payment');
      }
      if (
        installment.status === InstallmentStatus.CANCELLED ||
        installment.installmentPlan.status === InstallmentPlanStatus.CANCELLED ||
        installment.installmentPlan.cancelledAt
      ) {
        throw new ValidationError('Cancelled installments cannot receive reallocated payments');
      }
    }
  }

  private static assertNoInstallmentOverAllocation(
    requestedAllocations: Array<{ installmentId: string; amount: Decimal }>,
    targetInstallments: Awaited<ReturnType<typeof PaymentsRepository.findInstallmentsByIds>>
  ) {
    for (const requested of requestedAllocations) {
      const installment = targetInstallments.find((target) => target.id === requested.installmentId);
      if (!installment) {
        throw new ValidationError('One or more target installments were not found');
      }
      const balance = calculateInstallmentBalance({
        amountDue: installment.amountDue,
        credits: settlementCredits(installment).map((allocation) => ({ amount: allocation.amount })),
        allocations: installment.paymentAllocations.map((allocation) => ({
          amount: allocation.amount,
          isVoided: isPaymentAllocationVoided(allocation),
        })),
      });
      if (requested.amount.greaterThan(balance.remainingBalance)) {
        throw new ValidationError('Reallocated amount exceeds target installment remaining balance');
      }
    }
  }

  static async recomputeAffectedStatuses(
    tx: FinancialTransactionClient,
    affected: { debtIds: string[]; planIds: string[] },
    paidDate: string | null
  ) {
    const businessDate = todayInBusinessTimezone();
    for (const debtId of affected.debtIds) {
      const debt = await DebtsRepository.findDebtById(debtId, tx);
      if (!debt) continue;
      const balance = calculateDebtBalance({
        originalAmount: debt.originalAmount,
        credits: settlementCredits(debt).map((allocation) => ({ amount: allocation.amount })),
        allocations: debt.paymentAllocations.map((allocation) => ({
          amount: allocation.amount,
          isVoided: isPaymentAllocationVoided(allocation),
        })),
      });
      const status = determineDebtStatus({
        isCancelled: debt.status === DebtStatus.CANCELLED || Boolean(debt.cancelledAt),
        dueDate: prismaDateToBusinessDate(debt.dueDate),
        businessDate,
        balance,
        overdueEligible: debt.kind !== DebtKind.PREPAID_PURCHASE,
      });
      await DebtsRepository.updateDebtStatus(tx, debtId, status);
    }

    for (const planId of affected.planIds) {
      const plan = await InstallmentPlansRepository.findPlanById(planId, tx);
      if (!plan) continue;
      const isPlanCancelled = plan.status === InstallmentPlanStatus.CANCELLED || Boolean(plan.cancelledAt);
      const installmentStatuses: InstallmentStatus[] = [];

      for (const installment of plan.installments) {
        const balance = calculateInstallmentBalance({
          amountDue: installment.amountDue,
          credits: settlementCredits(installment).map((allocation) => ({ amount: allocation.amount })),
          allocations: installment.paymentAllocations.map((allocation) => ({
            amount: allocation.amount,
            isVoided: isPaymentAllocationVoided(allocation),
          })),
        });
        const status = determineInstallmentStatus({
          isCancelled: isPlanCancelled || installment.status === InstallmentStatus.CANCELLED,
          dueDate: prismaDateToBusinessDate(installment.dueDate),
          businessDate,
          balance,
        });
        installmentStatuses.push(status);
        await InstallmentPlansRepository.updateInstallmentStatus(tx, installment.id, {
          status,
          paidDate:
            status === InstallmentStatus.PAID
              ? installment.paidDate ?? (paidDate ? businessDateToPrisma(paidDate) : null)
              : null,
        });
      }

      const planStatus = determineInstallmentPlanStatus({
        isCancelled: isPlanCancelled,
        installments: installmentStatuses.map((status) => ({ status })),
      });
      await InstallmentPlansRepository.updatePlanStatus(tx, planId, planStatus);
    }
  }

  private static getAffectedTargets(payment: PaymentWithDetails) {
    const debtIds = Array.from(
      new Set(payment.allocations.map((allocation) => allocation.debtId).filter(Boolean))
    ) as string[];
    const planIds = Array.from(
      new Set(
        payment.allocations
          .map((allocation) => allocation.installment?.installmentPlanId ?? null)
          .filter(Boolean)
      )
    ) as string[];

    return { debtIds, planIds };
  }

  private static toAffectedTotals(affected: { debtIds: string[]; planIds: string[] }) {
    return {
      affectedDebtCount: affected.debtIds.length,
      affectedPlanCount: affected.planIds.length,
    };
  }

  private static toPaymentAuditValues(payment: PaymentWithDetails) {
    return {
      paymentId: payment.id,
      customerId: payment.customerId,
      totalAmount: moneyToApiString(payment.totalAmount),
      paymentDate: prismaDateToBusinessDate(payment.paymentDate),
      paymentMethod: payment.paymentMethod,
      reference: payment.reference,
      notes: payment.notes,
      idempotencyKey: payment.idempotencyKey,
      voidedAt: payment.voidedAt?.toISOString() ?? null,
      voidReason: payment.voidReason,
      allocations: payment.allocations.map((allocation) => ({
        id: allocation.id,
        debtId: allocation.debtId,
        installmentId: allocation.installmentId,
        installmentPlanId: allocation.installment?.installmentPlanId ?? null,
        amount: moneyToApiString(allocation.amount),
        voidedAt: allocation.voidedAt?.toISOString() ?? null,
      })),
    };
  }

  private static receiptAllocations(payment: PaymentReceiptRecord) {
    if (!payment.voidedAt) return payment.allocations.filter((allocation) => !allocation.voidedAt);
    return payment.allocations.filter((allocation) =>
      allocation.createdAt <= payment.voidedAt! &&
      (!allocation.voidedAt || allocation.voidedAt >= payment.voidedAt!)
    );
  }

  private static wasAllocationActiveAt(
    allocation: { createdAt: Date; voidedAt: Date | null },
    cutoff: Date
  ) {
    return allocation.createdAt <= cutoff && (!allocation.voidedAt || allocation.voidedAt > cutoff);
  }

  private static toReceiptUser(user: { id: string; fullName: string; username: string }) {
    return { id: user.id, name: user.fullName, username: user.username };
  }
}

function requireNamedPaymentCustomer(payment: { customerId: string | null }): string {
  if (!payment.customerId) throw new ValidationError('A receivable payment must have a real customer');
  return payment.customerId;
}

async function assertPaymentReferencesInScope(payment: PaymentWithDetails, scope: BranchScope, tx: FinancialTransactionClient) {
  await assertRecordInScope('payment', payment.id, scope, tx);
  for (const allocation of payment.allocations) {
    if (allocation.debtId) await assertRecordInScope('debt', allocation.debtId, scope, tx);
    if (allocation.installmentId) await assertRecordInScope('installment', allocation.installmentId, scope, tx);
  }
}
