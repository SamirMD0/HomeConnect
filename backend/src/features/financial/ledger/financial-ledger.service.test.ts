import {
  DebtKind,
  DebtStatus,
  InstallmentPlanFrequency,
  InstallmentPlanStatus,
  InstallmentStatus,
  PaymentMethod,
  SalesOrderPaymentStatus,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FinancialLedgerDebtRecord,
  FinancialLedgerPaymentRecord,
  FinancialLedgerPlanRecord,
} from './financial-ledger.repository';
import { FinancialLedgerService } from './financial-ledger.service';
const phase3bScope = { mode: 'all' as const, branchIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] };
vi.mock('../../branches/parent-branch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../branches/parent-branch')>()),
  assertRecordInScope: vi.fn().mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
}));


const { repositoryMock } = vi.hoisted(() => ({
  repositoryMock: {
    loadFinancialLedger: vi.fn(),
    loadCorrectionMarkers: vi.fn(),
  },
}));

vi.mock('./financial-ledger.repository', () => ({
  FinancialLedgerRepository: repositoryMock,
}));

vi.mock('../index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../index')>();
  return {
    ...actual,
    todayInBusinessTimezone: vi.fn(() => '2026-07-24'),
  };
});

const customer = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Ali Ahmad',
  phone: '70123456',
};

function businessDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function makeDebt(overrides: Record<string, unknown> = {}): FinancialLedgerDebtRecord {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    customerId: customer.id,
    customer,
    description: 'Television',
    kind: DebtKind.STANDARD,
    originalAmount: new Decimal('600.00'),
    dueDate: businessDate('2026-08-10'),
    status: DebtStatus.UNPAID,
    notes: null,
    createdById: '11111111-1111-4111-8111-111111111111',
    createdAt: new Date('2026-07-24T09:00:00.000Z'),
    updatedAt: new Date('2026-07-24T09:00:00.000Z'),
    cancelledAt: null,
    cancelledById: null,
    cancelReason: null,
    salesOrder: null,
    paymentAllocations: [],
    ...overrides,
  } as unknown as FinancialLedgerDebtRecord;
}

function makeDebtAllocation(
  debtId: string,
  amount: string,
  paymentOverrides: Record<string, unknown> = {}
): FinancialLedgerDebtRecord['paymentAllocations'][number] {
  return {
    id: `allocation-${debtId}-${amount}`,
    paymentId: `payment-${debtId}-${amount}`,
    debtId,
    installmentId: null,
    amount: new Decimal(amount),
    createdAt: new Date('2026-07-24T10:00:00.000Z'),
    payment: {
      id: `payment-${debtId}-${amount}`,
      voidedAt: null,
      ...paymentOverrides,
    },
  } as unknown as FinancialLedgerDebtRecord['paymentAllocations'][number];
}

function makeInstallment(
  installmentNumber: number,
  dueDate: string,
  amountDue = '100.00',
  overrides: Record<string, unknown> = {}
): FinancialLedgerPlanRecord['installments'][number] {
  return {
    id: `66666666-6666-4666-8666-66666666666${installmentNumber}`,
    installmentPlanId: '55555555-5555-4555-8555-555555555555',
    installmentNumber,
    dueDate: businessDate(dueDate),
    amountDue: new Decimal(amountDue),
    status: InstallmentStatus.PENDING,
    paidDate: null,
    createdAt: new Date('2026-07-24T09:00:00.000Z'),
    updatedAt: new Date('2026-07-24T09:00:00.000Z'),
    paymentAllocations: [],
    ...overrides,
  } as unknown as FinancialLedgerPlanRecord['installments'][number];
}

function makeInstallmentAllocation(
  installmentId: string,
  amount: string,
  paymentOverrides: Record<string, unknown> = {}
): FinancialLedgerPlanRecord['installments'][number]['paymentAllocations'][number] {
  return {
    id: `allocation-${installmentId}-${amount}`,
    paymentId: `payment-${installmentId}-${amount}`,
    debtId: null,
    installmentId,
    amount: new Decimal(amount),
    createdAt: new Date('2026-07-24T10:00:00.000Z'),
    payment: {
      id: `payment-${installmentId}-${amount}`,
      voidedAt: null,
      ...paymentOverrides,
    },
  } as unknown as FinancialLedgerPlanRecord['installments'][number]['paymentAllocations'][number];
}

function makePlan(overrides: Record<string, unknown> = {}): FinancialLedgerPlanRecord {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    customerId: customer.id,
    customer,
    description: 'Refrigerator',
    totalAmount: new Decimal('300.00'),
    startDate: businessDate('2026-08-10'),
    installmentCount: 3,
    frequency: InstallmentPlanFrequency.MONTHLY,
    status: InstallmentPlanStatus.ACTIVE,
    notes: null,
    createdById: '11111111-1111-4111-8111-111111111111',
    createdAt: new Date('2026-07-24T09:00:00.000Z'),
    updatedAt: new Date('2026-07-24T09:00:00.000Z'),
    cancelledAt: null,
    cancelledById: null,
    cancelReason: null,
    installments: [
      makeInstallment(1, '2026-08-10'),
      makeInstallment(2, '2026-09-10'),
      makeInstallment(3, '2026-10-10'),
    ],
    ...overrides,
  } as unknown as FinancialLedgerPlanRecord;
}

function makePayment(overrides: Record<string, unknown> = {}): FinancialLedgerPaymentRecord {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    customerId: customer.id,
    customer,
    totalAmount: new Decimal('150.00'),
    paymentDate: businessDate('2026-08-15'),
    paymentMethod: PaymentMethod.CASH,
    reference: 'receipt-1',
    notes: null,
    idempotencyKey: null,
    createdById: '11111111-1111-4111-8111-111111111111',
    createdAt: new Date('2026-08-15T10:00:00.000Z'),
    voidedAt: null,
    voidedById: null,
    voidReason: null,
    allocations: [],
    ...overrides,
  } as unknown as FinancialLedgerPaymentRecord;
}

function mockRecordSet(overrides: Record<string, unknown> = {}) {
  repositoryMock.loadFinancialLedger.mockResolvedValue({
    debts: [],
    plans: [],
    payments: [],
    totalPaid: new Decimal('0.00'),
    ...overrides,
  });
  repositoryMock.loadCorrectionMarkers.mockResolvedValue({
    debts: new Map(),
    plans: new Map(),
    payments: new Map(),
  });
}

function baseQuery(overrides: Record<string, unknown> = {}) {
  return {
    type: 'ALL',
    includeCancelled: false,
    includeCompleted: false,
    correctedOnly: false,
    page: 1,
    limit: 25,
    sortBy: 'createdAt',
    sortOrder: 'desc',
    ...overrides,
  } as Parameters<typeof FinancialLedgerService.getFinancialLedger>[0];
}

describe('FinancialLedgerService', () => {
  it('recognizes customerless counter cash once in collection summaries without changing outstanding', async () => {
    const counter = makePayment({ customerId: null, customer: null, salesOrderId: 'counter-sale',
      currency: 'LBP', exchangeRate: new Decimal('89500'), totalAmount: new Decimal('8950000'),
      baseAmount: new Decimal('100'), allocations: [] });
    mockRecordSet({ debts: [makeDebt()], payments: [counter] });
    const result = await FinancialLedgerService.getFinancialLedger(baseQuery({ includeCompleted: true }), phase3bScope);
    expect(result.summary.totalPaid).toBe('100.00');
    expect(result.summary.totalOutstanding).toBe('600.00');
    expect(result.items.find((item) => item.type === 'PAYMENT')).toMatchObject({ customer: null, currency: 'LBP', amount: '8950000', baseAmount: '100.00' });
    const cashOnly = await FinancialLedgerService.getFinancialLedger(baseQuery({ type: 'PAYMENT' }), phase3bScope);
    expect(cashOnly.summary.totalPaid).toBe('100.00');
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('says which currency each debt, plan and allocation is in, so pounds are not shown as dollars', async () => {
    mockRecordSet({
      debts: [makeDebt({ currency: 'LBP' })],
      plans: [makePlan({ currency: 'LBP' })],
      payments: [makePayment({ allocations: [
        { id: 'a1', debtId: makeDebt().id, installmentId: null, amount: new Decimal('10'), createdAt: new Date(), debt: { id: makeDebt().id, description: 'Television', currency: 'LBP' }, installment: null },
        { id: 'a2', debtId: null, installmentId: 'i1', amount: new Decimal('5'), createdAt: new Date(), debt: null, installment: { id: 'i1', installmentPlanId: 'p1', installmentPlan: { id: 'p1', description: 'Fridge', currency: 'USD' } } },
      ] })],
    });

    const result = await FinancialLedgerService.getFinancialLedger(baseQuery({ includeCompleted: true }), phase3bScope);

    const byType = Object.fromEntries(result.items.map((item) => [item.type, item]));
    expect(byType.DEBT).toMatchObject({ currency: 'LBP' });
    expect(byType.INSTALLMENT_PLAN).toMatchObject({ currency: 'LBP' });
    expect((byType.PAYMENT as { allocations: Array<{ currency: string }> }).allocations.map((row) => row.currency)).toEqual(['LBP', 'USD']);
  });

  it('adds pound records to the totals at their dollar value', async () => {
    const lbp = { currency: 'LBP', exchangeRate: new Decimal('90000') };
    const allocation = { amount: new Decimal('900000'), paymentAmount: new Decimal('900000') };
    const debt = makeDebt({ currency: 'LBP', originalAmount: new Decimal('4500000'), baseOriginalAmount: new Decimal('50'),
      paymentAllocations: [{ ...makeDebtAllocation('d', '900000', lbp), ...allocation }] });
    const plan = makePlan({ currency: 'LBP', totalAmount: new Decimal('9000000'), baseTotalAmount: new Decimal('100'),
      installments: [makeInstallment(1, '2026-08-10', '9000000', { baseAmountDue: new Decimal('100') })] });
    const payment = makePayment({ ...lbp, totalAmount: new Decimal('900000'), baseAmount: new Decimal('10'),
      allocations: [{ id: 'a', debtId: debt.id, installmentId: null, ...allocation, createdAt: new Date(), debt: { id: debt.id, description: 'x', currency: 'LBP' }, installment: null }] });
    mockRecordSet({ debts: [debt, makeDebt({ id: 'usd' })], plans: [plan], payments: [payment] });

    const all = await FinancialLedgerService.getFinancialLedger(baseQuery({ includeCompleted: true }), phase3bScope);
    expect(all.summary).toMatchObject({ totalOutstanding: '740.00', totalPaid: '10.00' });
    // The rows themselves stay in pounds.
    expect(all.items.find((item) => item.id === debt.id)).toMatchObject({ currency: 'LBP', remainingBalance: '3600000.00' });

    const august = await FinancialLedgerService.getFinancialLedger(baseQuery({ dueFrom: '2026-08-01', dueTo: '2026-08-31' }), phase3bScope);
    expect(august.summary.totalOutstanding).toBe('740.00');

    mockRecordSet({ payments: [payment] });
    const payments = await FinancialLedgerService.getFinancialLedger(baseQuery({ type: 'PAYMENT' }), phase3bScope);
    expect(payments.summary.totalPaid).toBe('10.00');
  });

  it('returns zero summary and empty pagination without financial data', async () => {
    mockRecordSet();

    const result = await FinancialLedgerService.getFinancialLedger(baseQuery({ includeCompleted: true }), phase3bScope);

    expect(result.summary.basis).toBe('filtered');
    expect(result.summary.totalOutstanding).toBe('0.00');
    expect(result.summary.totalPaid).toBe('0.00');
    expect(result.items).toEqual([]);
    expect(result.pagination.totalPages).toBe(1);
  });

  it('displays a linked partially-paid sale as partial without counting counter cash as a debt payment', async () => {
    const debt = makeDebt({
      salesOrder: {
        paymentStatus: SalesOrderPaymentStatus.PARTIALLY_PAID,
        paidAmount: new Decimal('180.00'),
      },
    });
    mockRecordSet({ debts: [debt] });

    const result = await FinancialLedgerService.getFinancialLedger(baseQuery(), phase3bScope);

    expect(result.items[0]).toMatchObject({
      type: 'DEBT',
      status: DebtStatus.UNPAID,
      displayStatus: DebtStatus.PARTIALLY_PAID,
      saleDepositAmount: '180.00',
      totalPaid: '0.00',
      remainingBalance: '600.00',
    });
  });

  it('hides completed rows by default and places them after active rows when included', async () => {
    const activeDebt = makeDebt({
      id: '33333333-3333-4333-8333-333333333331',
      description: 'Newest active bill',
      createdAt: new Date('2026-07-24T12:00:00.000Z'),
    });
    const completedDebt = makeDebt({
      id: '33333333-3333-4333-8333-333333333332',
      description: 'Completed bill',
      originalAmount: new Decimal('100.00'),
      status: DebtStatus.PAID,
      paymentAllocations: [
        makeDebtAllocation('33333333-3333-4333-8333-333333333332', '100.00'),
      ],
      createdAt: new Date('2026-07-25T12:00:00.000Z'),
    });
    const olderActiveDebt = makeDebt({
      id: '33333333-3333-4333-8333-333333333333',
      description: 'Older active bill',
      createdAt: new Date('2026-07-23T12:00:00.000Z'),
    });
    mockRecordSet({ debts: [completedDebt, olderActiveDebt, activeDebt] });

    const defaultResult = await FinancialLedgerService.getFinancialLedger(baseQuery(), phase3bScope);
    const includedResult = await FinancialLedgerService.getFinancialLedger(
      baseQuery({ includeCompleted: true }), phase3bScope
    );

    expect(defaultResult.items.map((item) => item.id)).toEqual([activeDebt.id, olderActiveDebt.id]);
    expect(includedResult.items.map((item) => item.id)).toEqual([
      activeDebt.id,
      olderActiveDebt.id,
      completedDebt.id,
    ]);
  });

  it('serializes debt, plan, and one multi-allocation payment item without double-counting payment rows', async () => {
    const debt = makeDebt({
      id: '33333333-3333-4333-8333-333333333331',
      paymentAllocations: [
        makeDebtAllocation('33333333-3333-4333-8333-333333333331', '200.00'),
      ],
    });
    const firstInstallment = makeInstallment(1, '2026-07-10', '100.00', {
      paymentAllocations: [
        makeInstallmentAllocation('66666666-6666-4666-8666-666666666661', '100.00'),
      ],
    });
    const secondInstallment = makeInstallment(2, '2026-08-10', '100.00', {
      paymentAllocations: [
        makeInstallmentAllocation('66666666-6666-4666-8666-666666666662', '50.00'),
      ],
    });
    const plan = makePlan({
      installments: [firstInstallment, secondInstallment, makeInstallment(3, '2026-09-10')],
    });
    const payment = makePayment({
      allocations: [
        {
          id: 'allocation-1',
          debtId: null,
          installmentId: firstInstallment.id,
          amount: new Decimal('100.00'),
          createdAt: new Date('2026-08-15T10:00:00.000Z'),
          debt: null,
          installment: {
            id: firstInstallment.id,
            installmentPlanId: plan.id,
            installmentPlan: {
              id: plan.id,
              description: plan.description,
            },
          },
        },
        {
          id: 'allocation-2',
          debtId: null,
          installmentId: secondInstallment.id,
          amount: new Decimal('50.00'),
          createdAt: new Date('2026-08-15T10:00:01.000Z'),
          debt: null,
          installment: {
            id: secondInstallment.id,
            installmentPlanId: plan.id,
            installmentPlan: {
              id: plan.id,
              description: plan.description,
            },
          },
        },
      ],
    });
    mockRecordSet({
      debts: [debt],
      plans: [plan],
      payments: [payment],
      totalPaid: new Decimal('350.00'),
    });

    const result = await FinancialLedgerService.getFinancialLedger(baseQuery({ includeCompleted: true }), phase3bScope);

    expect(result.summary.totalOutstanding).toBe('550.00');
    expect(result.summary.totalPaid).toBe('350.00');
    expect(result.summary.activeDebtCount).toBe(1);
    expect(result.summary.activePlanCount).toBe(1);
    expect(result.summary.activeCustomerCount).toBe(1);
    expect(result.items.filter((item) => item.type === 'PAYMENT')).toHaveLength(1);
    expect(result.items.find((item) => item.type === 'PAYMENT')).toMatchObject({
      amount: '150.00',
      correction: {
        hasCorrections: false,
        correctionCount: 0,
        lastCorrectedAt: null,
      },
      allocations: expect.arrayContaining([
        expect.objectContaining({ amount: '100.00' }),
        expect.objectContaining({ amount: '50.00' }),
      ]),
    });
  });

  it('no longer exposes prepaid metrics: prepaid purchases live in their own section', async () => {
    const standardDebt = makeDebt({
      id: '33333333-3333-4333-8333-333333333331',
      description: 'Standard bill',
      originalAmount: new Decimal('500.00'),
    });
    mockRecordSet({ debts: [standardDebt] });

    const allResult = await FinancialLedgerService.getFinancialLedger(
      baseQuery({ includeCompleted: true }), phase3bScope
    );

    expect(allResult.summary.activeDebtCount).toBe(1);
    expect(allResult.summary.activeCustomerCount).toBe(1);
    expect(allResult.summary).not.toHaveProperty('totalPrepaidAdminDebt');
    expect(allResult.summary).not.toHaveProperty('activePrepaidCount');
    // Standard debts carry no admin debt; that concept belongs to prepaid only.
    expect(allResult.items[0]).toMatchObject({ adminDebt: '0.00' });
  });

  it('asks the repository for debts when the type filter selects them', async () => {
    mockRecordSet({ debts: [makeDebt({ id: '33333333-3333-4333-8333-333333333334' })] });

    await FinancialLedgerService.getFinancialLedger(
      baseQuery({ type: 'DEBT', includeCompleted: true }), phase3bScope
    );

    expect(repositoryMock.loadFinancialLedger).toHaveBeenLastCalledWith(
      expect.objectContaining({
        includeDebts: true,
        includePlans: false,
        includePayments: false,
      }), phase3bScope
    );
  });

  it('uses month-filtered installment paid amounts for total paid when due dates are filtered', async () => {
    const plan = makePlan({
      totalAmount: new Decimal('300.00'),
      installments: [
        makeInstallment(1, '2026-08-10', '100.00', {
          paymentAllocations: [
            makeInstallmentAllocation('66666666-6666-4666-8666-666666666661', '40.00'),
          ],
        }),
        makeInstallment(2, '2026-09-10', '100.00'),
        makeInstallment(3, '2026-10-10', '100.00'),
      ],
    });
    mockRecordSet({
      plans: [plan],
      payments: [],
    });

    const result = await FinancialLedgerService.getFinancialLedger(
      baseQuery({
        dueFrom: '2026-08-01',
        dueTo: '2026-08-31',
        paymentFrom: '2026-08-01',
        paymentTo: '2026-08-31',
      }), phase3bScope
    );

    expect(result.summary.totalOutstanding).toBe('60.00');
    expect(result.summary.totalPaid).toBe('40.00');
    expect(result.summary.activeCustomerCount).toBe(1);
    expect(result.items.find((item) => item.type === 'INSTALLMENT_PLAN')).toMatchObject({
      periodSummary: {
        dueFrom: '2026-08-01',
        dueTo: '2026-08-31',
        installmentCount: 1,
        totalDue: '100.00',
        totalPaid: '40.00',
        totalRemaining: '60.00',
      },
    });
  });

  it('marks corrected rows and supports the corrected-only ledger filter', async () => {
    const debt = makeDebt({
      id: '33333333-3333-4333-8333-333333333331',
      description: 'Corrected TV',
    });
    const plan = makePlan({
      id: '55555555-5555-4555-8555-555555555551',
      description: 'Uncorrected refrigerator',
    });
    mockRecordSet({
      debts: [debt],
      plans: [plan],
    });
    repositoryMock.loadCorrectionMarkers.mockResolvedValue({
      debts: new Map([
        [
          debt.id,
          {
            hasCorrections: true,
            correctionCount: 2,
            lastCorrectedAt: new Date('2026-08-20T11:00:00.000Z'),
          },
        ],
      ]),
      plans: new Map(),
      payments: new Map(),
    });

    const result = await FinancialLedgerService.getFinancialLedger(baseQuery({ correctedOnly: true }), phase3bScope);

    expect(repositoryMock.loadCorrectionMarkers).toHaveBeenCalledWith({
      debtIds: [debt.id],
      planIds: [plan.id],
      paymentIds: [],
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      type: 'DEBT',
      description: 'Corrected TV',
      correction: {
        hasCorrections: true,
        correctionCount: 2,
        lastCorrectedAt: '2026-08-20T11:00:00.000Z',
      },
    });
  });

  it('excludes cancelled obligations by default and includes them when requested', async () => {
    const cancelledDebt = makeDebt({
      status: DebtStatus.CANCELLED,
      cancelledAt: new Date('2026-07-24T10:00:00.000Z'),
      cancelReason: 'Returned',
    });
    mockRecordSet({ debts: [cancelledDebt] });

    const defaultResult = await FinancialLedgerService.getFinancialLedger(baseQuery(), phase3bScope);
    const includedResult = await FinancialLedgerService.getFinancialLedger(
      baseQuery({ includeCancelled: true, status: 'CANCELLED' }), phase3bScope
    );

    expect(defaultResult.items).toEqual([]);
    expect(includedResult.items).toHaveLength(1);
    expect(includedResult.items[0]).toMatchObject({ type: 'DEBT', status: 'CANCELLED' });
  });

  it('filters overdue obligations and paginates the normalized item list', async () => {
    mockRecordSet({
      debts: [
        makeDebt({
          id: '33333333-3333-4333-8333-333333333331',
          description: 'Old phone',
          dueDate: businessDate('2026-07-01'),
        }),
        makeDebt({
          id: '33333333-3333-4333-8333-333333333332',
          description: 'Future TV',
          dueDate: businessDate('2026-08-10'),
        }),
      ],
      plans: [
        makePlan({
          id: '55555555-5555-4555-8555-555555555551',
          installments: [makeInstallment(1, '2026-07-10')],
        }),
      ],
    });

    const result = await FinancialLedgerService.getFinancialLedger(
      baseQuery({ type: 'OVERDUE', page: 2, limit: 1 }), phase3bScope
    );

    expect(result.pagination.total).toBe(2);
    expect(result.pagination.page).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].type).toBe('DEBT');
  });

  it('passes customer search and date filters to the repository', async () => {
    mockRecordSet();

    await FinancialLedgerService.getFinancialLedger(
      baseQuery({
        search: '7012',
        dueFrom: '2026-08-01',
        paymentTo: '2026-08-31',
        type: 'PAYMENT',
      }), phase3bScope
    );

    expect(repositoryMock.loadFinancialLedger).toHaveBeenCalledWith(
      expect.objectContaining({
        search: '7012',
        includeDebts: false,
        includePlans: false,
        includePayments: true,
        dueFrom: new Date(Date.UTC(2026, 7, 1)),
        paymentTo: new Date(Date.UTC(2026, 7, 31)),
      }), phase3bScope
    );
  });
});
