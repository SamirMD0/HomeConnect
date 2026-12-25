import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerFinancialSummary } from '../types/customer-financial.types';
import { AddFinancialObligationDialog } from './AddFinancialObligationDialog';
import { CustomerDebtsList } from './CustomerDebtsList';
import { CustomerFinancialProfile } from './CustomerFinancialProfile';
import { DebtDetails } from './DebtDetails';
import { FinancialStatusBadge } from './FinancialStatusBadge';
import { FinancialSummaryCards } from './FinancialSummaryCards';
import { InstallmentPlanDetails } from './InstallmentPlanDetails';
import { InstallmentPlansList } from './InstallmentPlansList';
import { NextDueCard } from './NextDueCard';
import { OverdueItemsList } from './OverdueItemsList';
import { RecentPaymentsList } from './RecentPaymentsList';
import { negativeMoneyInput, subtractMoneyInput } from '../utils/money-input';
import { MemoryRouter } from 'react-router-dom';
import { CancelDebtDialog } from './CancelDebtDialog';
import { CancelInstallmentPlanDialog } from './CancelInstallmentPlanDialog';
import { EditDebtDialog } from './EditDebtDialog';
import { EditInstallmentPlanDialog } from './EditInstallmentPlanDialog';
import { ReallocatePaymentDialog } from './ReallocatePaymentDialog';
import { VoidPaymentDialog } from './VoidPaymentDialog';
import { canRecordCustomerPayment } from '../utils/financial-auth';
import { RecordDebtPaymentDialog } from './RecordDebtPaymentDialog';
import { RecordPlanPaymentDialog } from './RecordPlanPaymentDialog';

const { authHookMock, debtDetailHookMock, planDetailHookMock, summaryHookMock } = vi.hoisted(() => ({
  authHookMock: vi.fn(),
  debtDetailHookMock: vi.fn(),
  planDetailHookMock: vi.fn(),
  summaryHookMock: vi.fn(),
}));

vi.mock('../../../hooks/useAuth', () => ({
  useAuth: authHookMock,
}));

vi.mock('../hooks/useCustomerFinancialSummary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/useCustomerFinancialSummary')>();
  return {
    ...actual,
    useDebtDetail: debtDetailHookMock,
    useInstallmentPlanDetail: planDetailHookMock,
    useCustomerFinancialSummary: summaryHookMock,
  };
});

const summary: CustomerFinancialSummary = {
  customer: {
    id: 'customer-1',
    name: 'Ali Ahmad',
    phone: '70123456',
    address: null,
    notes: null,
    isActive: true,
  },
  summary: {
    totalOutstanding: '850.00',
    singleDebtOutstanding: '400.00',
    installmentPlanOutstanding: '450.00',
    totalPrepaidAdminDebt: '0.00',
    totalPaid: '350.00',
    activeDebtCount: 1,
    activePrepaidCount: 0,
    activePlanCount: 1,
    overdueDebtCount: 1,
    overdueInstallmentCount: 1,
    nextDueDate: '2026-08-10',
    nextDueAmount: '400.00',
  },
  debts: [
    {
      id: 'debt-1',
      kind: 'STANDARD',
      description: 'Television',
      originalAmount: '600.00',
      totalPaid: '200.00',
      remainingBalance: '400.00',
      adminDebt: '0.00',
      dueDate: '2026-08-10',
      status: 'PARTIALLY_PAID',
      calculatedStatus: 'PARTIALLY_PAID',
      storedStatus: 'PARTIALLY_PAID',
      notes: null,
      createdAt: '2026-07-24T09:00:00.000Z',
      updatedAt: '2026-07-24T09:00:00.000Z',
      createdBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      cancellation: null,
    },
    {
      id: 'debt-2',
      kind: 'STANDARD',
      description: 'Cancelled phone',
      originalAmount: '100.00',
      totalPaid: '0.00',
      remainingBalance: '100.00',
      adminDebt: '0.00',
      dueDate: '2026-09-10',
      status: 'CANCELLED',
      calculatedStatus: 'CANCELLED',
      storedStatus: 'CANCELLED',
      notes: null,
      createdAt: '2026-07-24T09:00:00.000Z',
      updatedAt: '2026-07-24T09:00:00.000Z',
      createdBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      cancellation: {
        cancelledAt: '2026-07-25T09:00:00.000Z',
        reason: 'Returned',
        cancelledBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      },
    },
  ],
  installmentPlans: [
    {
      id: 'plan-1',
      description: 'Refrigerator',
      totalAmount: '600.00',
      totalPaid: '150.00',
      remainingBalance: '450.00',
      startDate: '2026-08-01',
      installmentCount: 6,
      frequency: 'MONTHLY',
      completedInstallmentCount: 1,
      overdueInstallmentCount: 1,
      nextDueDate: '2026-08-10',
      status: 'OVERDUE',
      calculatedStatus: 'OVERDUE',
      storedStatus: 'ACTIVE',
      notes: null,
      createdAt: '2026-07-24T09:00:00.000Z',
      updatedAt: '2026-07-24T09:00:00.000Z',
      createdBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      cancellation: null,
      scheduleSummary: {
        totalInstallments: 6,
        completedInstallments: 1,
        remainingInstallments: 5,
        nextInstallment: {
          id: 'installment-2',
          installmentNumber: 2,
          dueDate: '2026-08-10',
          remainingAmount: '50.00',
          status: 'PARTIALLY_PAID',
        },
      },
    },
  ],
  overdueItems: [
    {
      type: 'DEBT',
      obligationId: 'debt-old',
      planId: null,
      description: 'Old phone',
      dueDate: '2026-07-01',
      originalDueAmount: '50.00',
      paidAmount: '0.00',
      remainingAmount: '50.00',
      daysOverdue: 23,
      calculatedStatus: 'OVERDUE',
    },
    {
      type: 'INSTALLMENT',
      obligationId: 'installment-1',
      planId: 'plan-1',
      description: 'Refrigerator',
      dueDate: '2026-07-10',
      originalDueAmount: '100.00',
      paidAmount: '50.00',
      remainingAmount: '50.00',
      daysOverdue: 14,
      calculatedStatus: 'OVERDUE',
    },
  ],
  nextDue: {
    date: '2026-08-10',
    totalAmount: '450.00',
    items: [
      {
        type: 'DEBT',
        id: 'debt-1',
        planId: null,
        description: 'Television',
        remainingAmount: '400.00',
      },
      {
        type: 'INSTALLMENT',
        id: 'installment-2',
        planId: 'plan-1',
        description: 'Refrigerator',
        remainingAmount: '50.00',
      },
    ],
  },
  recentPayments: [
    {
      id: 'payment-1',
      totalAmount: '150.00',
      paymentDate: '2026-08-15',
      paymentMethod: 'CASH',
      reference: 'receipt-1',
      notes: null,
      idempotencyKey: null,
      createdAt: '2026-08-15T10:00:00.000Z',
      createdBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      voidedAt: null,
      voidReason: null,
      voidedBy: null,
      allocations: [
        {
          id: 'allocation-1',
          targetType: 'INSTALLMENT',
          debtId: null,
          installmentId: 'installment-1',
          planId: 'plan-1',
          description: 'Refrigerator',
          amount: '100.00',
          createdAt: '2026-08-15T10:00:00.000Z',
        },
        {
          id: 'allocation-2',
          targetType: 'INSTALLMENT',
          debtId: null,
          installmentId: 'installment-2',
          planId: 'plan-1',
          description: 'Refrigerator',
          amount: '50.00',
          createdAt: '2026-08-15T10:00:00.000Z',
        },
      ],
    },
    {
      id: 'payment-2',
      totalAmount: '25.00',
      paymentDate: '2026-08-16',
      paymentMethod: 'CASH',
      reference: null,
      notes: null,
      idempotencyKey: null,
      createdAt: '2026-08-16T10:00:00.000Z',
      createdBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      voidedAt: '2026-08-17T10:00:00.000Z',
      voidReason: 'Duplicate',
      voidedBy: { id: 'admin-1', name: 'Admin User', username: 'admin' },
      allocations: [],
    },
  ],
};

describe('customer financial profile components', () => {
  it('renders every correction and cancellation dialog without a password field', () => {
    const onSuccess = vi.fn();
    const debt = { ...summary.debts[0], customer: summary.customer, payments: [] };
    const plan = { ...summary.installmentPlans[0], customer: summary.customer, schedule: [], payments: [] };
    const dialogs = [
      <EditDebtDialog customerId="customer-1" debt={debt} onSuccess={onSuccess} />,
      <CancelDebtDialog customerId="customer-1" debt={{ ...debt, totalPaid: '0.00', calculatedStatus: 'UNPAID' }} onSuccess={onSuccess} />,
      <EditInstallmentPlanDialog customerId="customer-1" plan={plan} onSuccess={onSuccess} />,
      <CancelInstallmentPlanDialog customerId="customer-1" plan={plan} onSuccess={onSuccess} />,
      <VoidPaymentDialog customerId="customer-1" payment={summary.recentPayments[0]} sourceScreen="CUSTOMER_PROFILE" onSuccess={onSuccess} />,
      <ReallocatePaymentDialog customerId="customer-1" planId={plan.id} payment={summary.recentPayments[0]} schedule={[]} onSuccess={onSuccess} />,
    ];
    for (const dialog of dialogs) {
      const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{dialog}</QueryClientProvider>);
      expect(html).toContain('type="submit"');
      expect(html).not.toMatch(/type="password"|accountPassword|Account password/);
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    authHookMock.mockReturnValue({
      user: { id: 'admin-1', username: 'admin', fullName: 'Admin User', role: 'ADMIN' },
    });
  });

  it('renders summary values from the API contract without client-side recomputation', () => {
    const html = renderToStaticMarkup(<FinancialSummaryCards summary={summary.summary} />);

    expect(html).toContain('$850.00');
    expect(html).toContain('$400.00');
    expect(html).toContain('$450.00');
    expect(html).toContain('$350.00');
    expect(html).toContain('Balance due');
    expect(html).toContain('Next due');
    expect(html).not.toContain('Deposits held');
    expect(html).toContain('2 items past due date');
  });

  it('adds new deposits to the old prepaid money on the deposits card', () => {
    const card = (patch: object) => renderToStaticMarkup(<FinancialSummaryCards summary={{ ...summary.summary, ...patch }} />);
    const both = card({ totalPrepaidAdminDebt: '-70.00', activePrepaidCount: 1, advanceHeldUsd: '200.00' });
    expect(both).toContain('Deposits held');
    expect(both).toContain('$270.00');
    expect(card({ totalPrepaidAdminDebt: '0.00', activePrepaidCount: 0, advanceHeldUsd: '200.00' })).toContain('$200.00');
    expect(both).not.toContain('awaiting delivery');
  });

  it('lets staff record from invoice and plan lists while keeping corrections hidden', () => {
    const invoice = renderToStaticMarkup(<CustomerDebtsList debts={summary.debts} onOpenDebt={() => undefined} canRecord canMutate={false} onRecordPayment={() => undefined} onEditDebt={() => undefined} onCancelDebt={() => undefined} />);
    const plan = renderToStaticMarkup(<InstallmentPlansList plans={summary.installmentPlans} onOpenPlan={() => undefined} canRecord canMutate={false} onRecordPayment={() => undefined} onCancelPlan={() => undefined} />);
    for (const html of [invoice, plan]) {
      expect(html).toContain('>Payment</button>');
      expect(html).not.toMatch(/>Edit<|>Cancel<|>Delete/);
    }
  });

  it.each(['EMPLOYEE', 'ACCOUNTANT'])('offers recording but no corrections in %s detail views', role => {
    expect(canRecordCustomerPayment(role)).toBe(true);
    expect(canRecordCustomerPayment('UNKNOWN')).toBe(false);
    debtDetailHookMock.mockReturnValue({ data: { ...summary.debts[0], payments: [] }, isLoading: false });
    planDetailHookMock.mockReturnValue({ data: { ...summary.installmentPlans[0], payments: [], schedule: [] }, isLoading: false });
    const noop = () => undefined;
    const views = [<DebtDetails debtId="debt-1" canRecord canMutate={false} onRecordPayment={noop} onEditDebt={noop} onCancelDebt={noop} />, <InstallmentPlanDetails planId="plan-1" canRecord canMutate={false} onRecordPayment={noop} onEditPlan={noop} onCancelPlan={noop} />];
    for (const view of views) {
      const html = renderToStaticMarkup(view);
      expect(html).toContain('Record payment');
      expect(html).not.toMatch(/>Edit<|>Delete|Reallocate|Void payment/);
    }
  });

  it('explains and locks staff payment dates while leaving the admin date editable', () => {
    for (const role of ['EMPLOYEE', 'ACCOUNTANT', 'ADMIN']) {
      authHookMock.mockReturnValue({ user: { role } });
      for (const dialog of [<RecordDebtPaymentDialog customerId="customer-1" debt={summary.debts[0]} onSuccess={() => undefined} />, <RecordPlanPaymentDialog customerId="customer-1" plan={summary.installmentPlans[0]} onSuccess={() => undefined} />]) {
        const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{dialog}</QueryClientProvider>);
        if (role === 'ADMIN') expect(html).not.toContain('readOnly');
        else {
          expect(html).toMatch(/<input(?=[^>]*name="paymentDate")(?=[^>]*readOnly)[^>]*>/);
          expect(html).toContain('today in the business timezone');
        }
      }
    }
  });

  it('renders next due same-date items and the empty state', () => {
    const html = renderToStaticMarkup(<NextDueCard nextDue={summary.nextDue} />);
    const emptyHtml = renderToStaticMarkup(<NextDueCard nextDue={null} />);

    expect(html).toContain('$450.00');
    expect(html).toContain('Television');
    expect(html).toContain('Refrigerator');
    expect(emptyHtml).toContain('No outstanding payments');
  });

  it('shows pound debts, plans and overdue items in pounds', () => {
    const lbp = { currency: 'LBP' as const };
    const html = renderToStaticMarkup(<>
      <CustomerDebtsList debts={summary.debts.map((debt) => ({ ...debt, ...lbp }))} onOpenDebt={() => undefined} />
      <InstallmentPlansList plans={summary.installmentPlans.map((plan) => ({ ...plan, ...lbp }))} onOpenPlan={() => undefined} />
      <OverdueItemsList items={summary.overdueItems.map((item) => ({ ...item, ...lbp }))} />
    </>);
    expect(html).toContain('LBP');
    expect(html).not.toContain('$');
  });

  it('renders overdue debt and installment items in API order', () => {
    const html = renderToStaticMarkup(<OverdueItemsList items={summary.overdueItems} />);

    expect(html.indexOf('Old phone')).toBeLessThan(html.indexOf('Refrigerator'));
    expect(html).toContain('$50.00');
    expect(html).toContain('23 days');
  });

  it('renders debt statuses, cancellation state, and empty state', () => {
    const html = renderToStaticMarkup(
      <CustomerDebtsList debts={summary.debts} onOpenDebt={() => undefined} />
    );
    const emptyHtml = renderToStaticMarkup(
      <CustomerDebtsList debts={[]} onOpenDebt={() => undefined} />
    );

    expect(html).toContain('Partially paid');
    expect(html).toContain('Cancelled');
    expect(html).toContain('Returned');
    expect(emptyHtml).toContain('No invoices');
  });

  it('renders an unknown financial status as a neutral badge instead of crashing', () => {
    const html = renderToStaticMarkup(
      <FinancialStatusBadge type="debt" status={'WRITTEN_OFF' as never} />
    );
    const missingHtml = renderToStaticMarkup(
      <FinancialStatusBadge type="installment" status={undefined} />
    );

    expect(html).toContain('Written Off');
    expect(html).toContain('bg-slate-100');
    expect(missingHtml).toContain('Unknown');
  });

  it('offers direct editing for active invoices only to users who can mutate', () => {
    const props = { debts: summary.debts, onOpenDebt: () => undefined, onEditDebt: () => undefined };
    const adminHtml = renderToStaticMarkup(<CustomerDebtsList {...props} canMutate />);
    const readOnlyHtml = renderToStaticMarkup(<CustomerDebtsList {...props} canMutate={false} />);
    expect(adminHtml.match(/>Edit<\/button>/g)).toHaveLength(1);
    expect(readOnlyHtml).not.toContain('>Edit</button>');
  });

  it('renders eligible debt mutation actions for admins only', () => {
    const prepaidDebt = {
      ...summary.debts[0],
      id: 'prepaid-1',
      kind: 'PREPAID_PURCHASE' as const,
      description: 'Reserved AC',
      totalPaid: '100.00',
      remainingBalance: '300.00',
      calculatedStatus: 'PARTIALLY_PAID' as const,
      status: 'PARTIALLY_PAID' as const,
    };
    const adminHtml = renderToStaticMarkup(
      <CustomerDebtsList
        debts={[...summary.debts, prepaidDebt]}
        onOpenDebt={() => undefined}
        canMutate
        onRecordPayment={() => undefined}
        onCancelDebt={() => undefined}
      />
    );
    const readOnlyHtml = renderToStaticMarkup(
      <CustomerDebtsList
        debts={summary.debts}
        onOpenDebt={() => undefined}
        canMutate={false}
        onRecordPayment={() => undefined}
        onCancelDebt={() => undefined}
      />
    );

    expect(adminHtml).toContain('Payment');
    expect(adminHtml).toContain('Cancel pre-paid');
    expect(adminHtml).not.toContain('Cancel</button>');
    expect(readOnlyHtml).not.toContain('Payment');
    expect(readOnlyHtml).not.toContain('Cancel pre-paid');
    expect(readOnlyHtml).not.toContain('Cancel</button>');
  });

  it('renders plan counts, statuses, next due, and empty state', () => {
    const html = renderToStaticMarkup(
      <InstallmentPlansList plans={summary.installmentPlans} onOpenPlan={() => undefined} />
    );
    const emptyHtml = renderToStaticMarkup(
      <InstallmentPlansList plans={[]} onOpenPlan={() => undefined} />
    );

    expect(html).toContain('1/6 complete');
    expect(html).toContain('1 overdue');
    expect(html).toContain('Overdue');
    expect(html).toContain('10/08/2026');
    expect(emptyHtml).toContain('No payment plans');
  });

  it('renders eligible installment-plan mutation actions for admins only', () => {
    const adminHtml = renderToStaticMarkup(
      <InstallmentPlansList
        plans={summary.installmentPlans}
        onOpenPlan={() => undefined}
        canMutate
        onRecordPayment={() => undefined}
        onCancelPlan={() => undefined}
      />
    );
    const completedHtml = renderToStaticMarkup(
      <InstallmentPlansList
        plans={[
          {
            ...summary.installmentPlans[0],
            calculatedStatus: 'COMPLETED',
            status: 'COMPLETED',
            totalPaid: '600.00',
            remainingBalance: '0.00',
          },
        ]}
        onOpenPlan={() => undefined}
        canMutate
        onRecordPayment={() => undefined}
        onCancelPlan={() => undefined}
      />
    );

    expect(adminHtml).toContain('Payment');
    expect(adminHtml).not.toContain('Cancel</button>');
    expect(completedHtml).not.toMatch(/>\s*Payment\s*<\/button>/);
    expect(completedHtml).not.toContain('Cancel</button>');
  });

  it('labels an allocation as unknown when the server sends no target type', () => {
    const [payment] = summary.recentPayments;
    const allocation = { ...payment.allocations[0], targetType: undefined } as unknown as typeof payment.allocations[number];
    const html = renderToStaticMarkup(
      <RecentPaymentsList payments={[{ ...payment, allocations: [allocation] }]} />
    );

    expect(html).toContain('Unknown');
  });

  it('renders each payment once with multiple allocations under the same payment', () => {
    const html = renderToStaticMarkup(
      <RecentPaymentsList
        payments={summary.recentPayments}
        canMutate
        onVoidPayment={() => undefined}
      />
    );
    const readOnlyHtml = renderToStaticMarkup(
      <RecentPaymentsList payments={summary.recentPayments} />
    );

    expect(html.match(/receipt-1/g)).toHaveLength(1);
    expect(html.match(/Refrigerator/g)).toHaveLength(2);
    expect(html).toContain('Voided');
    expect(html.match(/Void payment/g)).toHaveLength(1);
    expect(html).toContain('Duplicate');
    expect(html).toContain('#/payments/payment-1/receipt');
    expect(html).toContain('#/payments/payment-2/receipt');
    expect(readOnlyHtml).not.toContain('Void payment');
    expect(readOnlyHtml).toContain('#/payments/payment-2/receipt');
  });

  it('offers Edit on live receipts to admins only', () => {
    const html = renderToStaticMarkup(
      <RecentPaymentsList payments={summary.recentPayments} canMutate onEditPayment={() => undefined} />
    );
    const readOnlyHtml = renderToStaticMarkup(
      <RecentPaymentsList payments={summary.recentPayments} onEditPayment={() => undefined} />
    );
    // One live receipt and one voided one in the fixture: only the live one is editable.
    expect(html.match(/>Edit<\/button>/g)).toHaveLength(1);
    expect(readOnlyHtml).not.toContain('>Edit</button>');
  });

  it('renders read-only debt details and installment plan schedule details', () => {
    debtDetailHookMock.mockReturnValue({
      data: {
        ...summary.debts[0],
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        payments: [summary.recentPayments[1]],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    planDetailHookMock.mockReturnValue({
      data: {
        ...summary.installmentPlans[0],
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        schedule: [
          {
            id: 'installment-1',
            installmentNumber: 1,
            dueDate: '2026-08-01',
            amountDue: '100.00',
            totalPaid: '100.00',
            remainingAmount: '0.00',
            status: 'PAID',
            storedStatus: 'PAID',
            paidDate: '2026-08-15',
          },
          {
            id: 'installment-2',
            installmentNumber: 2,
            dueDate: '2026-09-01',
            amountDue: '100.00',
            totalPaid: '50.00',
            remainingAmount: '50.00',
            status: 'PARTIALLY_PAID',
            storedStatus: 'PARTIALLY_PAID',
            paidDate: null,
          },
        ],
        payments: [summary.recentPayments[0]],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const debtHtml = renderToStaticMarkup(<DebtDetails debtId="debt-1" />);
    const planHtml = renderToStaticMarkup(<InstallmentPlanDetails planId="plan-1" />);

    expect(debtHtml).toContain('Television');
    expect(debtHtml).toContain('Remaining balance');
    expect(debtHtml).toContain('$400.00');
    expect(planHtml).toContain('Schedule');
    expect(planHtml).toContain('Amount due');
    expect(planHtml).toContain('Partially paid');
  });

  it('hides debt delete action for admins when the debt has payments', () => {
    debtDetailHookMock.mockReturnValue({
      data: {
        ...summary.debts[0],
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        payments: [summary.recentPayments[1]],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <DebtDetails
        debtId="debt-1"
        canMutate
        onEditDebt={() => undefined}
        onRecordPayment={() => undefined}
        onCancelDebt={() => undefined}
      />
    );

    expect(html).toContain('Edit');
    expect(html).toContain('Record payment');
    expect(html).toContain('Void or reverse payments before deleting this debt.');
    expect(html).not.toContain('Delete debt');
  });

  it('sends a paid deposit to the Deposits page instead of cancelling it here', () => {
    const cancel = (totalPaid: string) => renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <CancelDebtDialog
          customerId="customer-1"
          debt={{ id: 'prepaid-1', kind: 'PREPAID_PURCHASE', description: 'Reserved AC', originalAmount: '400.00', totalPaid, remainingBalance: '300.00', dueDate: '2026-12-30', status: 'PARTIALLY_PAID' }}
          onSuccess={() => undefined}
        />
      </MemoryRouter></QueryClientProvider>
    );
    expect(cancel('100.00')).toContain('Cancel and refund this deposit from the Deposits page.');
    expect(cancel('100.00')).toContain('href="/prepaid"');
    expect(cancel('100.00')).not.toContain('type="submit"');
    expect(cancel('0.00')).toContain('type="submit"');
  });

  it('offers the cancel button on a paid prepaid record, which leads to the Deposits page', () => {
    debtDetailHookMock.mockReturnValue({
      data: {
        ...summary.debts[0],
        kind: 'PREPAID_PURCHASE',
        description: 'Reserved AC',
        totalPaid: '100.00',
        remainingBalance: '300.00',
        calculatedStatus: 'PARTIALLY_PAID',
        status: 'PARTIALLY_PAID',
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        payments: [summary.recentPayments[1]],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <DebtDetails
        debtId="prepaid-1"
        canMutate
        onEditDebt={() => undefined}
        onRecordPayment={() => undefined}
        onCancelDebt={() => undefined}
      />
    );

    expect(html).toContain('Prepaid purchase');
    expect(html).toContain('Cancel pre-paid');
    expect(html).not.toContain('Void or reverse payments before deleting this debt.');
  });

  it('renders installment plan details with missing statuses instead of crashing', () => {
    planDetailHookMock.mockReturnValue({
      data: {
        ...summary.installmentPlans[0],
        calculatedStatus: undefined,
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        schedule: [
          {
            id: 'installment-1',
            installmentNumber: 1,
            dueDate: '2026-08-01',
            amountDue: '100.00',
            totalPaid: '0.00',
            remainingAmount: '100.00',
            status: undefined,
            storedStatus: undefined,
            paidDate: null,
          },
        ],
        payments: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const html = renderToStaticMarkup(<InstallmentPlanDetails planId="plan-1" />);

    expect(html).toContain('Refrigerator');
    expect(html.match(/Unknown/g)).toHaveLength(2);
  });

  it('renders installment plan detail edit/delete actions for admins', () => {
    planDetailHookMock.mockReturnValue({
      data: {
        ...summary.installmentPlans[0],
        totalPaid: '0.00',
        remainingBalance: '600.00',
        calculatedStatus: 'ACTIVE',
        status: 'ACTIVE',
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        schedule: [],
        payments: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <InstallmentPlanDetails
        planId="plan-1"
        canMutate
        onEditPlan={() => undefined}
        onRecordPayment={() => undefined}
        onCancelPlan={() => undefined}
      />
    );

    expect(html).toContain('Edit');
    expect(html).toContain('Delete plan');
    expect(html).toContain('Record payment');
  });

  it('shows delete as available for installment plans with payments without password confirmation', () => {
    planDetailHookMock.mockReturnValue({
      data: {
        ...summary.installmentPlans[0],
        totalPaid: '150.00',
        calculatedStatus: 'ACTIVE',
        status: 'ACTIVE',
        customer: { id: 'customer-1', name: 'Ali Ahmad', phone: '70123456' },
        schedule: [],
        payments: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <InstallmentPlanDetails
        planId="plan-1"
        canMutate
        onEditPlan={() => undefined}
        onCancelPlan={() => undefined}
      />
    );

    expect(html).toContain('Delete plan');
    expect(html).toContain('Edit');
    expect(html).not.toContain('disabled=""');
  });

  it('renders loading, success, and error states at the profile level', () => {
    summaryHookMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    expect(
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}><CustomerFinancialProfile customerId="customer-1" /></QueryClientProvider>
      )
    ).toContain('Loading customer financial profile');

    summaryHookMock.mockReturnValue({
      data: summary,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    const successHtml = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}><CustomerFinancialProfile customerId="customer-1" /></QueryClientProvider>
    );
    expect(successHtml).toContain('Customer account');
    expect(successHtml).toContain('Show cancelled records');
    expect(successHtml).toContain('New invoice or plan');

    authHookMock.mockReturnValue({
      user: { id: 'employee-1', username: 'employee', fullName: 'Employee User', role: 'EMPLOYEE' },
    });
    const employeeHtml = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}><CustomerFinancialProfile customerId="customer-1" /></QueryClientProvider>
    );
    expect(employeeHtml).not.toContain('New invoice or plan');

    summaryHookMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: { response: { status: 404 } },
      refetch: vi.fn(),
    });
    expect(
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}><CustomerFinancialProfile customerId="customer-1" /></QueryClientProvider>
      )
    ).toContain('Customer not found');
  });

  it('renders add-obligation selector with display-only customer context', () => {
    const html = renderToStaticMarkup(
      <AddFinancialObligationDialog customer={summary.customer} onSuccess={() => undefined} />
    );

    expect(html).toContain('Ali Ahmad');
    expect(html).toContain('70123456');
    expect(html).toContain('Single debt');
    expect(html).toContain('Installment Plan');
    expect(html).not.toContain('Prepaid Purchase');
    expect(html).toContain('dir="auto"');
    expect(html).not.toContain('customerName');
  });

  it('calculates a remaining balance in cents and rejects overpayment', () => {
    expect(subtractMoneyInput('400.00', '100.00')).toBe('300.00');
    expect(negativeMoneyInput('300.00')).toBe('-300.00');
    expect(negativeMoneyInput('0.00')).toBe('0.00');
    expect(subtractMoneyInput('400.00', '400.01')).toBeNull();
  });
});
