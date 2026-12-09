import React, { useEffect, useState } from 'react';
import { CustomerAdvancesPanel } from '../../treasury/CustomerAdvancesPanel';
import { Link } from 'react-router-dom';
import { CustomerStatementPanel } from '../../documents/components/CustomerStatementPanel';
import { Modal } from '../../../components/ui/Modal';
import { useAuth } from '../../../hooks/useAuth';
import { useCustomerFinancialSummary } from '../hooks/useCustomerFinancialSummary';
import {
  CustomerFinancialSummary,
  DebtDetail,
  DebtSummaryItem,
  InstallmentPlanDetail,
  InstallmentPlanSummaryItem,
  RecentFinancialPayment,
} from '../types/customer-financial.types';
import { isFinancialAdmin, canRecordCustomerPayment } from '../utils/financial-auth';
import { AddFinancialObligationDialog } from './AddFinancialObligationDialog';
import { CancelDebtDialog } from './CancelDebtDialog';
import { CancelInstallmentPlanDialog } from './CancelInstallmentPlanDialog';
import { CustomerDebtsList } from './CustomerDebtsList';
import { DebtDetails } from './DebtDetails';
import { EditDebtDialog } from './EditDebtDialog';
import { EditInstallmentPlanDialog } from './EditInstallmentPlanDialog';
import { FinancialEmptyState } from './FinancialEmptyState';
import { FinancialErrorState } from './FinancialErrorState';
import { FinancialLoadingState } from './FinancialLoadingState';
import { FinancialSummaryCards } from './FinancialSummaryCards';
import { InstallmentPlanDetails } from './InstallmentPlanDetails';
import { InstallmentPlansList } from './InstallmentPlansList';
import { NextDueCard } from './NextDueCard';
import { OverdueItemsList } from './OverdueItemsList';
import { RecentPaymentsList } from './RecentPaymentsList';
import { RecordDebtPaymentDialog } from './RecordDebtPaymentDialog';
import { RecordPlanPaymentDialog } from './RecordPlanPaymentDialog';
import { VoidPaymentDialog } from './VoidPaymentDialog';
import { EditPaymentDialog } from './EditPaymentDialog';
import { CustomerPrepaidPanel } from '../../prepaid/components/CustomerPrepaidPanel';
import { useCustomerActivity } from '../../customers/hooks/useCustomers';
import { CustomerActivityTimeline } from '../../../pages/customers/components/CustomerActivityTimeline';
import { CustomerAttentionPanel } from '../../../pages/customers/components/CustomerAttentionPanel';
import { CustomerMonthStatusCard } from '../../../pages/customers/components/CustomerMonthStatusCard';

export type FinancialProfileTab =
  'overview' | 'debts' | 'prepaid' | 'plans' | 'payments' | 'overdue' | 'statement' | 'activity';

interface CustomerFinancialProfileProps {
  customerId: string;
  activeTab?: FinancialProfileTab;
  onTabChange?: (tab: FinancialProfileTab) => void;
  initialInvoiceId?: string;
}

const tabs: Array<{ id: FinancialProfileTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'debts', label: 'Invoices' },
  { id: 'plans', label: 'Payment plans' },
  { id: 'prepaid', label: 'Deposits' },
  { id: 'payments', label: 'Payments' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'statement', label: 'Statement' },
  { id: 'activity', label: 'Activity' },
];

export const CustomerFinancialProfile: React.FC<CustomerFinancialProfileProps> = ({
  customerId,
  activeTab: controlledTab,
  onTabChange,
  initialInvoiceId,
}) => {
  const { user } = useAuth();
  const [internalTab, setInternalTab] = useState<FinancialProfileTab>('overview');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: FinancialProfileTab) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [month, setMonth] = useState<string>();
  const [selectedDebtId, setSelectedDebtId] = useState<string | null>(null);
  useEffect(() => {
    if (initialInvoiceId) setSelectedDebtId(initialInvoiceId);
  }, [initialInvoiceId]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [debtForEdit, setDebtForEdit] = useState<DebtDetail | DebtSummaryItem | null>(null);
  const [debtForPayment, setDebtForPayment] = useState<DebtSummaryItem | DebtDetail | null>(null);
  const [debtForCancellation, setDebtForCancellation] = useState<
    DebtSummaryItem | DebtDetail | null
  >(null);
  const [planForPayment, setPlanForPayment] = useState<
    InstallmentPlanSummaryItem | InstallmentPlanDetail | null
  >(null);
  const [planForEdit, setPlanForEdit] = useState<InstallmentPlanDetail | null>(null);
  const [planForCancellation, setPlanForCancellation] = useState<
    InstallmentPlanSummaryItem | InstallmentPlanDetail | null
  >(null);
  const [paymentForVoid, setPaymentForVoid] = useState<RecentFinancialPayment | null>(null);
  const [paymentForEdit, setPaymentForEdit] = useState<RecentFinancialPayment | null>(null);
  const { data, isLoading, isError, error, refetch } = useCustomerFinancialSummary(customerId, {
    includeCancelled,
    includePayments: true,
    paymentLimit: 20,
    debtLimit: 50,
    planLimit: 50,
    month,
  });
  useEffect(() => {
    if (!month && data?.businessDate) setMonth(data.businessDate.slice(0, 7));
  }, [data?.businessDate, month]);
  const canMutateFinancialRecords = isFinancialAdmin(user?.role);
  const canRecordPayments = canRecordCustomerPayment(user?.role);

  if (isLoading) {
    return <FinancialLoadingState />;
  }

  if (isError || !data) {
    return (
      <FinancialErrorState
        title={getErrorTitle(error)}
        message={getErrorMessage(error)}
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }

  const hasNoFinancialData =
    data.debts.length === 0 &&
    data.installmentPlans.length === 0 &&
    data.recentPayments.length === 0 &&
    data.overdueItems.length === 0 &&
    !data.nextDue;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Customer account</h2>
          <p className="mt-1 text-sm text-slate-500">
            Balance due, open invoices, payment plans and payments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data.businessDate && (
            <Link
              to={`/customers/${customerId}/statement?from=${data.businessDate.slice(0, 4)}-01-01&to=${data.businessDate}`}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Print statement
            </Link>
          )}
          {canMutateFinancialRecords && (
            <button
              type="button"
              onClick={() => setIsAddDialogOpen(true)}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              New invoice or plan
            </button>
          )}
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={includeCancelled}
              onChange={(event) => setIncludeCancelled(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            Show cancelled records
          </label>
        </div>
      </div>

      <FinancialSummaryCards summary={data.summary} />
      <CustomerAdvancesPanel
        customerId={customerId}
        storeCreditHeld={data.summary.storeCreditHeld}
      />
      <CustomerAttentionPanel data={data} />
      {data.summary.month && <CustomerMonthStatusCard month={data.summary.month} />}

      {hasNoFinancialData && (
        <FinancialEmptyState
          title="No open account activity"
          description="This customer has no invoices, payment plans, overdue items, or payments yet."
        />
      )}

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto border-b border-slate-200 px-4">
          <div
            className="flex min-w-max gap-6"
            role="tablist"
            aria-label="Customer financial sections"
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium transition-colors ${
                  activeTab === tab.id
                    ? 'border-brand-500 text-brand-600'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 sm:p-6">
          <FinancialTabPanel
            activeTab={activeTab}
            data={data}
            onOpenDebt={setSelectedDebtId}
            onOpenPlan={setSelectedPlanId}
            onEditDebt={setDebtForEdit}
            canMutate={canMutateFinancialRecords}
            canRecord={canRecordPayments}
            onRecordDebtPayment={setDebtForPayment}
            onCancelDebt={setDebtForCancellation}
            onRecordPlanPayment={setPlanForPayment}
            onCancelPlan={setPlanForCancellation}
            onVoidPayment={setPaymentForVoid}
            onEditPayment={setPaymentForEdit}
            customerId={customerId}
          />
        </div>
      </div>

      <Modal
        isOpen={isAddDialogOpen}
        onClose={() => setIsAddDialogOpen(false)}
        title="New invoice or payment plan"
        maxWidth="max-w-3xl"
      >
        <AddFinancialObligationDialog
          customer={data.customer}
          onSuccess={() => setIsAddDialogOpen(false)}
        />
      </Modal>

      <Modal
        isOpen={Boolean(selectedDebtId)}
        onClose={() => setSelectedDebtId(null)}
        title="Invoice details"
        maxWidth="max-w-4xl"
      >
        <DebtDetails
          debtId={selectedDebtId}
          canMutate={canMutateFinancialRecords}
          canRecord={canRecordPayments}
          onEditDebt={(debt) => {
            setSelectedDebtId(null);
            setDebtForEdit(debt);
          }}
          onRecordPayment={setDebtForPayment}
          onCancelDebt={setDebtForCancellation}
          onVoidPayment={setPaymentForVoid}
          onEditPayment={setPaymentForEdit}
        />
      </Modal>

      <Modal
        isOpen={Boolean(debtForEdit)}
        onClose={() => setDebtForEdit(null)}
        title="Edit invoice"
        maxWidth="max-w-2xl"
      >
        {debtForEdit && (
          <EditDebtDialog
            customerId={customerId}
            debt={debtForEdit}
            onSuccess={() => setDebtForEdit(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(selectedPlanId)}
        onClose={() => setSelectedPlanId(null)}
        title="Payment plan details"
        maxWidth="max-w-5xl"
      >
        <InstallmentPlanDetails
          planId={selectedPlanId}
          canMutate={canMutateFinancialRecords}
          canRecord={canRecordPayments}
          onEditPlan={(plan) => {
            setSelectedPlanId(null);
            setPlanForEdit(plan);
          }}
          onRecordPayment={setPlanForPayment}
          onCancelPlan={setPlanForCancellation}
          onVoidPayment={setPaymentForVoid}
          onEditPayment={setPaymentForEdit}
        />
      </Modal>

      <Modal
        isOpen={Boolean(planForEdit)}
        onClose={() => setPlanForEdit(null)}
        title="Edit payment plan"
        maxWidth="max-w-2xl"
      >
        {planForEdit && (
          <EditInstallmentPlanDialog
            customerId={customerId}
            plan={planForEdit}
            onSuccess={() => setPlanForEdit(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(debtForPayment)}
        onClose={() => setDebtForPayment(null)}
        title="Receive payment for invoice"
        maxWidth="max-w-2xl"
      >
        {debtForPayment && (
          <RecordDebtPaymentDialog
            customerId={customerId}
            debt={debtForPayment}
            onSuccess={() => setDebtForPayment(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(debtForCancellation)}
        onClose={() => setDebtForCancellation(null)}
        title="Cancel invoice"
        maxWidth="max-w-xl"
      >
        {debtForCancellation && (
          <CancelDebtDialog
            customerId={customerId}
            debt={debtForCancellation}
            onSuccess={() => setDebtForCancellation(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(planForPayment)}
        onClose={() => setPlanForPayment(null)}
        title="Receive payment for plan"
        maxWidth="max-w-2xl"
      >
        {planForPayment && (
          <RecordPlanPaymentDialog
            customerId={customerId}
            plan={planForPayment}
            onSuccess={() => setPlanForPayment(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(planForCancellation)}
        onClose={() => setPlanForCancellation(null)}
        title="Cancel payment plan"
        maxWidth="max-w-xl"
      >
        {planForCancellation && (
          <CancelInstallmentPlanDialog
            customerId={customerId}
            plan={planForCancellation}
            onSuccess={() => setPlanForCancellation(null)}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(paymentForVoid)}
        onClose={() => setPaymentForVoid(null)}
        title="Void payment"
        maxWidth="max-w-xl"
      >
        {paymentForVoid && (
          <VoidPaymentDialog
            customerId={customerId}
            payment={paymentForVoid}
            sourceScreen="CUSTOMER_PROFILE"
            onSuccess={() => {
              setPaymentForVoid(null);
              void refetch();
            }}
          />
        )}
      </Modal>

      <Modal
        isOpen={Boolean(paymentForEdit)}
        onClose={() => setPaymentForEdit(null)}
        title="Edit receipt"
        maxWidth="max-w-xl"
      >
        {paymentForEdit && (
          <EditPaymentDialog
            customerId={customerId}
            payment={paymentForEdit}
            sourceScreen="CUSTOMER_PROFILE"
            onSuccess={() => {
              setPaymentForEdit(null);
              void refetch();
            }}
          />
        )}
      </Modal>
    </div>
  );
};

interface FinancialTabPanelProps {
  activeTab: FinancialProfileTab;
  data: CustomerFinancialSummary;
  onOpenDebt: (debtId: string) => void;
  onOpenPlan: (planId: string) => void;
  canMutate: boolean;
  canRecord: boolean;
  onRecordDebtPayment: (debt: DebtSummaryItem) => void;
  onCancelDebt: (debt: DebtSummaryItem) => void;
  onEditDebt: (debt: DebtSummaryItem) => void;
  onRecordPlanPayment: (plan: InstallmentPlanSummaryItem) => void;
  onCancelPlan: (plan: InstallmentPlanSummaryItem) => void;
  onVoidPayment: (payment: RecentFinancialPayment) => void;
  onEditPayment: (payment: RecentFinancialPayment) => void;
  customerId: string;
}

const FinancialTabPanel: React.FC<FinancialTabPanelProps> = ({
  activeTab,
  data,
  onOpenDebt,
  onOpenPlan,
  canMutate,
  canRecord,
  onRecordDebtPayment,
  onCancelDebt,
  onEditDebt,
  onRecordPlanPayment,
  onCancelPlan,
  onVoidPayment,
  onEditPayment,
  customerId,
}) => {
  if (activeTab === 'activity') return <CustomerActivityPanel customerId={customerId} />;
  if (activeTab === 'statement') return <CustomerStatementPanel customerId={customerId} />;
  if (activeTab === 'debts') {
    return (
      <CustomerDebtsList
        debts={data.debts.filter((debt) => debt.kind !== 'PREPAID_PURCHASE')}
        onOpenDebt={onOpenDebt}
        canMutate={canMutate}
        canRecord={canRecord}
        onRecordPayment={onRecordDebtPayment}
        onCancelDebt={onCancelDebt}
        onEditDebt={onEditDebt}
      />
    );
  }

  if (activeTab === 'prepaid') {
    return (
      <CustomerPrepaidPanel
        customer={data.customer}
        canMutate={canMutate}
        onOpenInvoice={onOpenDebt}
        onOpenPlan={onOpenPlan}
      />
    );
  }

  if (activeTab === 'plans') {
    return (
      <InstallmentPlansList
        plans={data.installmentPlans}
        onOpenPlan={onOpenPlan}
        canMutate={canMutate}
        canRecord={canRecord}
        onRecordPayment={onRecordPlanPayment}
        onCancelPlan={onCancelPlan}
      />
    );
  }

  if (activeTab === 'payments') {
    return (
      <RecentPaymentsList
        payments={data.recentPayments}
        canMutate={canMutate}
        onVoidPayment={onVoidPayment}
        onEditPayment={onEditPayment}
      />
    );
  }

  if (activeTab === 'overdue') {
    return (
      <OverdueItemsList items={data.overdueItems} onOpenDebt={onOpenDebt} onOpenPlan={onOpenPlan} />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
      <div className="space-y-6">
        <NextDueCard nextDue={data.nextDue} onOpenDebt={onOpenDebt} onOpenPlan={onOpenPlan} />
        <OverdueItemsList
          items={data.overdueItems}
          onOpenDebt={onOpenDebt}
          onOpenPlan={onOpenPlan}
        />
      </div>
      <RecentPaymentsList
        payments={data.recentPayments}
        canMutate={canMutate}
        onVoidPayment={onVoidPayment}
        onEditPayment={onEditPayment}
      />
    </div>
  );
};

const CustomerActivityPanel: React.FC<{ customerId: string }> = ({ customerId }) => {
  const activity = useCustomerActivity(customerId);
  if (activity.isLoading) return <p className="text-sm text-slate-500">Loading activity...</p>;
  if (activity.isError)
    return <p className="text-sm text-red-700">Activity could not be loaded.</p>;
  return <CustomerActivityTimeline items={activity.data ?? []} />;
};

function getErrorTitle(error: unknown): string {
  if (isAxiosLikeStatus(error, 404)) return 'Customer not found';
  if (isAxiosLikeStatus(error, 403)) return 'Permission denied';
  return 'Financial profile failed to load';
}

function getErrorMessage(error: unknown): string {
  if (isAxiosLikeStatus(error, 404)) {
    return 'The customer financial profile could not be found.';
  }
  if (isAxiosLikeStatus(error, 403)) {
    return 'You do not have permission to view this customer financial profile.';
  }
  return 'Check the connection and try again.';
}

function isAxiosLikeStatus(error: unknown, status: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof (error as { response?: { status?: number } }).response?.status === 'number' &&
    (error as { response?: { status?: number } }).response?.status === status
  );
}
