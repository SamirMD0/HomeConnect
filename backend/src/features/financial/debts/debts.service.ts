import { settlementCredits } from '../domain/settlement-credits';
import { splitAdvanceOverpayment } from '../domain/advance-overpayment';
import { advanceFromPayment } from '../../treasury/customer-advances';
import { staffPaymentDate, treasuryWriteBranch } from '../../treasury/treasury-policy';
import { CollectionsService } from '../collections/collections.service';
import { writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import {
  Currency,
  DebtKind,
  DebtStatus,
  FinancialCorrectionAction,
  FinancialCorrectionRecordType,
  PaymentMethod,
} from '@prisma/client';
import { parseExchangeRate } from '../domain/money';
import { Decimal } from '@prisma/client/runtime/library';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import {
  assertCanCancelDebt,
  assertIdempotentReplay,
  assertPositiveMoney,
  businessDateToPrisma,
  calculateDebtBalance,
  calculatePrepaidAdminDebt,
  createIdempotencyFingerprint,
  determineDebtStatus,
  FinancialRecordAlreadyPaidError,
  FinancialRecordCancelledError,
  isPaymentAllocationVoided,
  moneyToApiString,
  normalizeIdempotencyKey,
  parseBusinessDate,
  toBaseAmount,
  planDebtPaymentAllocation,
  prismaDateToBusinessDate,
  runFinancialTransaction,
  todayInBusinessTimezone,
  ZERO_MONEY,
} from '../index';
import type { FinancialTransactionClient } from '../infrastructure/transaction';
import { CreditLimitService } from '../credit-limits/credit-limit.service';
import { DebtsRepository, DebtWithDetails } from './debts.repository';
import { PrepaidRepository } from '../prepaid/prepaid.repository';
import { assertFinancialAdmin } from '../authorization/financial-policy';
import { writeFinancialCorrectionAudit } from '../corrections/correction-audit';
import { convertPaymentAllocation } from '../domain/currency-allocation';
import { ExchangeRatesService } from '../exchange-rates/exchange-rates.service';
import {
  CancelDebtInput,
  CreateDebtInput,
  CreateDebtPaymentInput,
  CreatePrepaidPurchaseInput,
  ListCustomerDebtsQueryInput,
  UpdateDebtInput,
} from './debts.validator';

interface AuthenticatedUser {
  userId: string;
  role: string;
}

interface DebtListResult {
  debts: DebtView[];
  total: number;
  page: number;
  limit: number;
}

interface DebtView {
  branchId: string;
  id: string;
  kind: DebtKind;
  customer: {
    id: string;
    name: string;
    phone: string;
  };
  description: string;
  originalAmount: string;
  currency: Currency;
  exchangeRate: string;
  baseOriginalAmount: string;
  totalPaid: string;
  remainingBalance: string;
  adminDebt: string;
  dueDate: string;
  status: DebtStatus;
  storedStatus: DebtStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: {
    id: string;
    name: string;
    username: string;
  };
  cancellation: {
    cancelledAt: string;
    reason: string | null;
    cancelledBy: {
      id: string;
      name: string;
      username: string;
    } | null;
  } | null;
  payments: DebtPaymentView[];
}

interface DebtPaymentView {
  branchId: string;
  id: string;
  totalAmount: string;
  currency: Currency;
  exchangeRate: string;
  baseAmount: string;
  sourceSalesOrderId: string | null;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  reference: string | null;
  notes: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  createdBy: {
    id: string;
    name: string;
    username: string;
  };
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: {
    id: string;
    name: string;
    username: string;
  } | null;
  allocations: Array<{
    id: string;
    targetType: 'DEBT' | 'INSTALLMENT' | 'UNKNOWN';
    debtId: string | null;
    installmentId: string | null;
    planId: string | null;
    description: string | null;
    paymentAmount: string;
    exchangeRate: string;
    amount: string;
    createdAt: string;
  }>;
}

export class DebtsService {
  static async createPrepaidPurchase(
    customerId: string,
    input: CreatePrepaidPurchaseInput,
    user: AuthenticatedUser, scope?: BranchScope
  ): Promise<DebtView> {
    if (scope) treasuryWriteBranch(scope);
    const customer = await DebtsRepository.findActiveCustomerById(customerId);
    if (!customer) {
      throw new NotFoundError('Customer not found');
    }

    const fullAmount = assertPositiveMoney(input.fullAmount);
    const paymentAmount = assertPositiveMoney(input.paymentAmount);
    if (paymentAmount.greaterThan(fullAmount)) {
      throw new ValidationError('Payment cannot exceed the full amount');
    }
    const businessDate = todayInBusinessTimezone();
    const idempotencyKey = input.idempotencyKey?.trim() || null;

    return runFinancialTransaction(async (tx) => {
      if (idempotencyKey) {
        // The prepaid payment carries the key (payments.idempotency_key is unique).
        const earlier = await tx.payment.findUnique({
          where: { idempotencyKey },
          select: { customerId: true, allocations: { select: { debtId: true } } },
        });
        const earlierDebt = earlier?.allocations[0]?.debtId;
        if (earlier) {
          if (earlier.customerId !== customerId || !earlierDebt)
            throw new ValidationError('This request id was already used for another payment.');
          const existing = await DebtsRepository.findDebtById(earlierDebt, tx);
          if (!existing) throw new NotFoundError('Prepaid purchase not found');
          return this.toDebtView(existing);
        }
      }
      const debt = await DebtsRepository.createDebt({
        customerId,
        description: input.itemName,
        kind: DebtKind.PREPAID_PURCHASE,
        originalAmount: fullAmount,
        dueDate: businessDateToPrisma(businessDate),
        status: DebtStatus.UNPAID,
        notes: input.notes ?? null,
        createdById: user.userId,
      }, tx);

      // Companion row carrying delivery state. Part of the same atomic write so a
      // prepaid debt can never exist without one.
      await PrepaidRepository.createForDebt(tx, { debtId: debt.id });

      const payment = await DebtsRepository.createPayment(tx, {
        customerId,
        totalAmount: paymentAmount,
        paymentDate: businessDateToPrisma(businessDate),
        paymentMethod: PaymentMethod.CASH,
        reference: null,
        notes: null,
        idempotencyKey,
        createdById: user.userId,
      });

      await DebtsRepository.createDebtPaymentAllocation(tx, {
        paymentId: payment.id,
        debtId: debt.id,
        amount: paymentAmount,
      });

      const refreshedDebt = await DebtsRepository.findDebtById(debt.id, tx);
      if (!refreshedDebt) {
        throw new NotFoundError('Prepaid purchase not found after creation');
      }
      const balance = this.calculateBalance(refreshedDebt);
      const status = determineDebtStatus({
        isCancelled: false,
        dueDate: businessDate,
        businessDate,
        balance,
        overdueEligible: false,
      });

      return this.toDebtView(await DebtsRepository.updateDebtStatus(tx, debt.id, status));
    });
  }

  static async createDebt(
    customerId: string,
    input: CreateDebtInput,
    user: AuthenticatedUser,
    tx?: FinancialTransactionClient,
    originalExchangeRate?: string,
    /** Deposits about to settle part of this debt, in USD: they do not count towards the credit limit. */
    depositBaseUsd: Decimal = ZERO_MONEY
  ): Promise<DebtView> {
    if (!tx) return runFinancialTransaction((client) => this.createDebt(customerId, input, user, client, originalExchangeRate, depositBaseUsd));
    const customer = tx
      ? await DebtsRepository.findActiveCustomerById(customerId, tx)
      : await DebtsRepository.findActiveCustomerById(customerId);
    if (!customer) {
      throw new NotFoundError('Customer not found');
    }

    const currency = input.currency ?? Currency.USD;
    const amount = assertPositiveMoney(input.amount, currency);
    const dueDate = parseBusinessDate(input.dueDate);
    const initialBalance = calculateDebtBalance({ originalAmount: amount });
    const status = determineDebtStatus({
      isCancelled: false,
      dueDate,
      businessDate: todayInBusinessTimezone(),
      balance: initialBalance,
      overdueEligible: true,
    });

    const exchangeRate = originalExchangeRate ? parseExchangeRate(originalExchangeRate) : await ExchangeRatesService.snapshotFor(
      currency,
      new Date(),
      tx
    );
    const data = {
      customerId,
      description: input.description,
      originalAmount: amount,
      currency,
      exchangeRate,
      baseOriginalAmount: toBaseAmount(amount, currency, exchangeRate, Decimal.ROUND_HALF_UP),
      dueDate: businessDateToPrisma(dueDate),
      status,
      notes: input.notes ?? null,
      createdById: user.userId,
    };
    const newBaseDebt = data.baseOriginalAmount.minus(depositBaseUsd);
    const decision = newBaseDebt.greaterThan(0) ? await CreditLimitService.check(tx, customer, newBaseDebt, input, user) : null;
    const debt = await DebtsRepository.createDebt(data, tx);
    await CreditLimitService.audit(tx, customerId, debt.id, decision, user);

    return this.toDebtView(debt);
  }

  static async listCustomerDebts(
    customerId: string,
    query: ListCustomerDebtsQueryInput
  ): Promise<DebtListResult> {
    const customer = await DebtsRepository.findActiveCustomerById(customerId);
    if (!customer) {
      throw new NotFoundError('Customer not found');
    }

    const page = query.page;
    const limit = query.limit;
    const { debts, total } = await DebtsRepository.listDebtsByCustomer({
      customerId,
      skip: (page - 1) * limit,
      take: limit,
      status: query.status,
      includeCancelled: query.includeCancelled,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    return {
      debts: debts.map((debt) => this.toDebtView(debt)),
      total,
      page,
      limit,
    };
  }

  static async getDebt(debtId: string): Promise<DebtView> {
    const debt = await DebtsRepository.findDebtById(debtId);
    if (!debt) {
      throw new NotFoundError('Debt not found');
    }
    return this.toDebtView(debt);
  }

  static async listDebtPayments(debtId: string): Promise<DebtPaymentView[]> {
    const debt = await DebtsRepository.findDebtById(debtId);
    if (!debt) {
      throw new NotFoundError('Debt not found');
    }
    return this.toPaymentHistory(debt);
  }

  static async updateDebt(
    debtId: string,
    input: UpdateDebtInput,
    user: AuthenticatedUser
  ): Promise<DebtView> {
    return this.correctDebt(debtId, input, user);
  }

  static async correctDebt(
    debtId: string,
    input: UpdateDebtInput,
    user: AuthenticatedUser
  ): Promise<DebtView> {
    assertFinancialAdmin(user);

    const correctingUser = await DebtsRepository.findUserIdentity(user.userId);
    if (!correctingUser) {
      throw new NotFoundError('Correcting user not found');
    }

    const dueDate = parseBusinessDate(input.dueDate);
    const correctedAmountInput = input.originalAmount ?? null;

    return runFinancialTransaction(async (tx) => {
      const debt = await DebtsRepository.findDebtById(debtId, tx);
      if (!debt) {
        throw new NotFoundError('Debt not found');
      }
      if ((debt.returnAllocations?.length ?? 0) > 0) throw new ValidationError('An obligation credited by a sales return cannot be corrected or cancelled independently');
      if ((debt.advanceApplications ?? []).some(row => !row.voidedAt)) throw new ValidationError('An obligation settled by an advance cannot be corrected or cancelled independently');

      const correctedAmount = correctedAmountInput
        ? assertPositiveMoney(correctedAmountInput, debt.currency ?? Currency.USD)
        : null;

      const balance = this.calculateBalance(debt);
      const originalAmount = correctedAmount ?? debt.originalAmount;
      if (originalAmount.lessThan(balance.totalSettled ?? balance.totalPaid)) {
        throw new ValidationError('Debt amount cannot be lower than the amount already paid or credited');
      }
      const status = determineDebtStatus({
        isCancelled: debt.status === DebtStatus.CANCELLED || Boolean(debt.cancelledAt),
        dueDate: input.dueDate,
        businessDate: todayInBusinessTimezone(),
        balance: calculateDebtBalance({
          originalAmount,
          allocations: debt.paymentAllocations.map((allocation) => ({
            amount: allocation.amount,
            isVoided: isPaymentAllocationVoided(allocation),
          })),
          credits: settlementCredits(debt).map((allocation) => ({ amount: allocation.amount })),
        }),
        overdueEligible: debt.kind !== DebtKind.PREPAID_PURCHASE,
      });
      const beforeValues = this.toDebtAuditValues(debt);

      const updatedDebt = await DebtsRepository.updateDebtDetails(tx, debtId, {
        originalAmount,
        baseOriginalAmount: toBaseAmount(
          originalAmount,
          debt.currency ?? Currency.USD,
          debt.exchangeRate ?? new Decimal(1),
          Decimal.ROUND_HALF_UP
        ),
        description: input.description,
        dueDate: businessDateToPrisma(dueDate),
        notes: input.notes ?? null,
        status,
        ...(debt.cancelledAt ? { cancelReason: input.cancelReason ?? debt.cancelReason } : {}),
      });

      const updatedBalance = this.calculateBalance(updatedDebt);
      await writeFinancialCorrectionAudit(
        {
          recordType: FinancialCorrectionRecordType.DEBT,
          recordId: debtId,
          customerId: debt.customerId,
          action: originalAmount.equals(debt.originalAmount)
            ? FinancialCorrectionAction.CORRECT_DETAILS
            : FinancialCorrectionAction.CORRECT_AMOUNT,
          correctedById: correctingUser.id,
          correctedByName: correctingUser.fullName,
          correctedByUsername: correctingUser.username,
          reason: input.reason,
          beforeValues,
          afterValues: this.toDebtAuditValues(updatedDebt),
          affectedTotals: {
            obligationRemainingBefore: moneyToApiString(balance.remainingBalance),
            obligationRemainingAfter: moneyToApiString(updatedBalance.remainingBalance),
          },
          sourceScreen: input.sourceScreen,
        },
        tx
      );

      return this.toDebtView(updatedDebt);
    });
  }

  static async recordDebtPayment(
    debtId: string,
    input: CreateDebtPaymentInput,
    user: AuthenticatedUser, scope: BranchScope
  ): Promise<DebtView> {
    writeBranch(scope);
    const result = await runFinancialTransaction((tx) => this.recordDebtPaymentInTransaction(tx, debtId, input, user, scope));
    await CollectionsService.refreshAfterPayment(scope);
    return result;
  }

  /** Runs inside a caller transaction, for batches that must commit or fail together. */
  static async recordDebtPaymentInTransaction(
    tx: FinancialTransactionClient,
    debtId: string,
    input: CreateDebtPaymentInput,
    user: AuthenticatedUser, scope: BranchScope,
    options: { treasuryExcludedReason?: 'CUSTOMER_IMPORT' } = {}
  ): Promise<DebtView> {
    treasuryWriteBranch(scope);
    const paymentCurrency = input.currency ?? Currency.USD;
    const paymentAmount = assertPositiveMoney(input.amount, paymentCurrency);
    const paymentMethod = input.paymentMethod ?? PaymentMethod.CASH;
    const paymentDate = parseBusinessDate(input.paymentDate);
    staffPaymentDate(user, paymentDate);
    const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);

    const debt = await DebtsRepository.findDebtById(debtId, tx);
    if (!debt) {
      throw new NotFoundError('Debt not found');
    }
    await assertRecordInScope('debt', debtId, scope, tx);

    const effectiveAt = businessDateToPrisma(paymentDate);
    const debtCurrency = debt.currency ?? Currency.USD;
    const paymentExchangeRate = await ExchangeRatesService.snapshotFor(paymentCurrency, effectiveAt, tx);
    const allocationExchangeRate = debtCurrency === paymentCurrency
      ? new Decimal(1)
      : await ExchangeRatesService.snapshotFor(Currency.LBP, effectiveAt, tx);
    const convertedAllocation = convertPaymentAllocation({
      paymentAmount,
      paymentCurrency,
      obligationCurrency: debtCurrency,
      exchangeRate: allocationExchangeRate,
    });

    if (idempotencyKey) {
      const existingPayment = await DebtsRepository.findPaymentByIdempotencyKey(tx, idempotencyKey);
      if (existingPayment) {
        await assertRecordInScope('payment', existingPayment.id, scope, tx);
        const debtAllocation = existingPayment.allocations.find(
          (allocation) => allocation.debtId === debtId && allocation.installmentId === null
        );
        const existingFingerprint = existingPayment.idempotencyFingerprint ?? createIdempotencyFingerprint({
          debtId: debtAllocation?.debtId ?? null,
          amount: moneyToApiString(existingPayment.totalAmount, existingPayment.currency),
          currency: existingPayment.currency ?? Currency.USD,
          paymentDate: prismaDateToBusinessDate(existingPayment.paymentDate),
          paymentMethod: existingPayment.paymentMethod,
          idempotencyKey: existingPayment.idempotencyKey,
          createdById: existingPayment.createdById,
        });
        const incomingFingerprint = createIdempotencyFingerprint({
          debtId,
          amount: moneyToApiString(paymentAmount, paymentCurrency),
          currency: paymentCurrency,
          paymentDate,
          paymentMethod,
          idempotencyKey,
          createdById: user.userId,
          ...(existingPayment.idempotencyFingerprint || input.treasuryBoxId ? { treasuryBoxId: input.treasuryBoxId ?? null } : {}),
          ...(input.cheque ? { cheque: input.cheque } : {}),
          ...(input.keepExtraAsAdvance ? { keepExtraAsAdvance: true } : {}),
        });

        assertIdempotentReplay({ existingFingerprint, incomingFingerprint });
        const refreshedDebt = await DebtsRepository.findDebtById(debtId, tx);
        if (!refreshedDebt) {
          throw new NotFoundError('Debt not found');
        }
        return this.toDebtView(refreshedDebt);
      }
    }

    if (debt.status === DebtStatus.CANCELLED || debt.cancelledAt) {
      throw new FinancialRecordCancelledError('Cannot record payment against a cancelled debt');
    }

    const balance = this.calculateBalance(debt);
    if (balance.isFullyPaid && !input.keepExtraAsAdvance) {
      throw new FinancialRecordAlreadyPaidError('Debt is already fully paid');
    }

    const split = splitAdvanceOverpayment({ paymentAmount, convertedAmount: convertedAllocation.amount, remaining: balance.remainingBalance,
      paymentCurrency, obligationCurrency: debtCurrency, rate: allocationExchangeRate, keepExtra: input.keepExtraAsAdvance });
    const allocationPlan = split.obligationAmount.gt(0) ? planDebtPaymentAllocation({
      debtId,
      paymentAmount: split.obligationAmount,
      remainingBalance: balance.remainingBalance,
      status: debt.status,
    }) : null;

    const payment = await DebtsRepository.createPayment(tx, {
      customerId: debt.customerId,
      totalAmount: paymentAmount,
      currency: paymentCurrency,
      exchangeRate: paymentExchangeRate,
      baseAmount: toBaseAmount(
        paymentAmount,
        paymentCurrency,
        paymentExchangeRate,
        Decimal.ROUND_HALF_UP
      ),
      paymentDate: businessDateToPrisma(paymentDate),
      paymentMethod,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      idempotencyKey,
      treasuryBoxId: input.treasuryBoxId,
      cheque: input.cheque,
      treasuryExcludedReason: options.treasuryExcludedReason ?? null,
      idempotencyFingerprint: createIdempotencyFingerprint({ debtId, amount: moneyToApiString(paymentAmount, paymentCurrency), currency: paymentCurrency, paymentDate, paymentMethod, idempotencyKey, createdById: user.userId, treasuryBoxId: input.treasuryBoxId ?? null, ...(input.cheque ? { cheque: input.cheque } : {}), ...(input.keepExtraAsAdvance ? { keepExtraAsAdvance: true } : {}) }),
      createdById: user.userId,
    });

    if (allocationPlan) await DebtsRepository.createDebtPaymentAllocation(tx, {
      paymentId: payment.id,
      debtId,
      amount: allocationPlan.amount,
      paymentAmount: split.paymentAllocated,
      exchangeRate: convertedAllocation.exchangeRate,
    });
    if (split.advanceAmount.gt(0)) await advanceFromPayment(tx, payment, split.advanceAmount);

    const refreshedDebt = await DebtsRepository.findDebtById(debtId, tx);
    if (!refreshedDebt) {
      throw new NotFoundError('Debt not found');
    }

    const refreshedBalance = this.calculateBalance(refreshedDebt);
    const status = determineDebtStatus({
      isCancelled: false,
      dueDate: prismaDateToBusinessDate(refreshedDebt.dueDate),
      businessDate: todayInBusinessTimezone(),
      balance: refreshedBalance,
      overdueEligible: refreshedDebt.kind !== DebtKind.PREPAID_PURCHASE,
    });

    const updatedDebt = await DebtsRepository.updateDebtStatus(tx, debtId, status);
    return this.toDebtView(updatedDebt);
  }

  static async cancelDebt(
    debtId: string,
    input: CancelDebtInput,
    user: AuthenticatedUser
  ): Promise<DebtView> {
    assertFinancialAdmin(user);

    return runFinancialTransaction(async (tx) => {
      const debt = await DebtsRepository.findDebtById(debtId, tx);
      if (!debt) {
        throw new NotFoundError('Debt not found');
      }
      if ((debt.returnAllocations?.length ?? 0) > 0) throw new ValidationError('An obligation credited by a sales return cannot be corrected or cancelled independently');
      if ((debt.advanceApplications ?? []).some(row => !row.voidedAt)) throw new ValidationError('An obligation settled by an advance cannot be corrected or cancelled independently');

      const balance = this.calculateBalance(debt);

      if (debt.kind === DebtKind.PREPAID_PURCHASE && balance.totalPaid.greaterThan(ZERO_MONEY)) {
        throw new ValidationError('Use Cancel and refund on the Deposits page / استخدم الإلغاء والاسترداد في صفحة العربون');
      }

      assertCanCancelDebt({
        status: debt.status,
        hasPayments: balance.totalPaid.greaterThan(ZERO_MONEY),
        reason: input.reason,
        cancelledById: user.userId,
      });

      const cancelledDebt = await DebtsRepository.cancelDebt(tx, debtId, {
        cancelledAt: new Date(),
        cancelledById: user.userId,
        cancelReason: input.reason,
      });

      return this.toDebtView(cancelledDebt);
    });
  }

  private static toDebtView(debt: DebtWithDetails): DebtView {
    const balance = this.calculateBalance(debt);
    const dueDate = prismaDateToBusinessDate(debt.dueDate);
    const status = determineDebtStatus({
      isCancelled: debt.status === DebtStatus.CANCELLED || Boolean(debt.cancelledAt),
      dueDate,
      businessDate: todayInBusinessTimezone(),
      balance,
      overdueEligible: debt.kind !== DebtKind.PREPAID_PURCHASE,
    });

    return {
      id: debt.id,
      branchId: debt.branchId,
      kind: debt.kind,
      customer: debt.customer,
      description: debt.description,
      originalAmount: moneyToApiString(debt.originalAmount),
      currency: debt.currency ?? Currency.USD,
      exchangeRate: (debt.exchangeRate ?? new Decimal(1)).toFixed(6),
      baseOriginalAmount: moneyToApiString(debt.baseOriginalAmount ?? debt.originalAmount),
      totalPaid: moneyToApiString(balance.totalPaid),
      remainingBalance: moneyToApiString(balance.remainingBalance),
      adminDebt: moneyToApiString(
        calculatePrepaidAdminDebt({
          kind: debt.kind,
          prepaidStatus: debt.prepaidPurchase?.status,
          isCancelled: debt.status === DebtStatus.CANCELLED || Boolean(debt.cancelledAt),
          totalPaid: balance.totalPaid,
        })
      ),
      dueDate,
      status,
      storedStatus: debt.status,
      notes: debt.notes,
      createdAt: debt.createdAt.toISOString(),
      updatedAt: debt.updatedAt.toISOString(),
      createdBy: {
        id: debt.createdBy.id,
        name: debt.createdBy.fullName,
        username: debt.createdBy.username,
      },
      cancellation: debt.cancelledAt
        ? {
            cancelledAt: debt.cancelledAt.toISOString(),
            reason: debt.cancelReason,
            cancelledBy: debt.cancelledBy
              ? {
                  id: debt.cancelledBy.id,
                  name: debt.cancelledBy.fullName,
                  username: debt.cancelledBy.username,
                }
              : null,
          }
        : null,
      payments: this.toPaymentHistory(debt),
    };
  }

  private static toPaymentHistory(debt: DebtWithDetails): DebtPaymentView[] {
    const paymentsById = new Map<string, DebtPaymentView>();

    for (const allocation of debt.paymentAllocations) {
      const payment = allocation.payment;
      if (!paymentsById.has(payment.id)) {
        paymentsById.set(payment.id, {
          id: payment.id,
          branchId: payment.branchId,
          totalAmount: moneyToApiString(payment.totalAmount, payment.currency ?? Currency.USD),
          currency: payment.currency ?? Currency.USD,
          exchangeRate: (payment.exchangeRate ?? new Decimal(1)).toFixed(6),
          baseAmount: moneyToApiString(payment.baseAmount ?? payment.totalAmount),
          sourceSalesOrderId: payment.salesOrderId ?? null,
          paymentDate: prismaDateToBusinessDate(payment.paymentDate),
          paymentMethod: payment.paymentMethod,
          reference: payment.reference,
          notes: payment.notes,
          idempotencyKey: payment.idempotencyKey,
          createdAt: payment.createdAt.toISOString(),
          createdBy: {
            id: payment.createdBy.id,
            name: payment.createdBy.fullName,
            username: payment.createdBy.username,
          },
          voidedAt: payment.voidedAt?.toISOString() ?? null,
          voidReason: payment.voidReason,
          voidedBy: payment.voidedBy
            ? {
                id: payment.voidedBy.id,
                name: payment.voidedBy.fullName,
                username: payment.voidedBy.username,
              }
            : null,
          allocations: payment.allocations.map((paymentAllocation) => ({
            id: paymentAllocation.id,
            targetType: paymentAllocation.debtId
              ? 'DEBT'
              : paymentAllocation.installmentId
                ? 'INSTALLMENT'
                : 'UNKNOWN',
            debtId: paymentAllocation.debtId,
            installmentId: paymentAllocation.installmentId,
            planId: null,
            // A payment can also cover other records; only this debt's name is loaded here.
            description: paymentAllocation.debtId === debt.id ? debt.description : null,
            amount: moneyToApiString(paymentAllocation.amount),
            paymentAmount: moneyToApiString(
              paymentAllocation.paymentAmount ?? paymentAllocation.amount,
              payment.currency ?? Currency.USD
            ),
            exchangeRate: (paymentAllocation.exchangeRate ?? new Decimal(1)).toFixed(6),
            createdAt: paymentAllocation.createdAt.toISOString(),
          })),
        });
      }
    }

    return Array.from(paymentsById.values()).sort((left, right) =>
      left.paymentDate === right.paymentDate
        ? left.createdAt.localeCompare(right.createdAt)
        : left.paymentDate.localeCompare(right.paymentDate)
    );
  }

  private static calculateBalance(debt: DebtWithDetails) {
    return calculateDebtBalance({
      originalAmount: debt.originalAmount,
      allocations: debt.paymentAllocations.map((allocation) => ({
        amount: allocation.amount,
        isVoided: isPaymentAllocationVoided(allocation),
      })),
      credits: settlementCredits(debt).map((allocation) => ({ amount: allocation.amount })),
    });
  }

  private static toDebtAuditValues(debt: DebtWithDetails) {
    return {
      kind: debt.kind,
      description: debt.description,
      originalAmount: moneyToApiString(debt.originalAmount),
      dueDate: prismaDateToBusinessDate(debt.dueDate),
      notes: debt.notes,
      status: debt.status,
      cancelReason: debt.cancelReason,
    };
  }

  static assertNoUnknownFinancialFieldsForTests(input: Record<string, unknown>) {
    const forbiddenFields = ['status', 'createdById', 'createdBy', 'totalPaid', 'remainingBalance'];
    const found = forbiddenFields.filter((field) => field in input);
    if (found.length > 0) {
      throw new ValidationError(`Forbidden financial fields: ${found.join(', ')}`);
    }
  }
}
