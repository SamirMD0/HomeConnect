import React, { useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, Plus, WalletCards } from 'lucide-react';
import { Button, PageHeader, Pagination, TablePanel, TableToolbar, Tabs, useListQuery } from '../components/ui';
import { GuardedModal } from '../components/ui/GuardedModal';
import { Modal } from '../components/ui/Modal';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { useAuth } from '../hooks/useAuth';
import { isRecordGone } from '../lib/record-gone';
import { BranchScopeContext } from '../features/branches/scope/BranchScopeProvider';
import { headerForSelection } from '../features/branches/scope/branch-scope-store';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../features/branches/scope/branch-ui';
import { DebtDetails } from '../features/customer-financial/components/DebtDetails';
import { EditDebtDialog } from '../features/customer-financial/components/EditDebtDialog';
import { InstallmentPlanDetails } from '../features/customer-financial/components/InstallmentPlanDetails';
import { CancelDebtDialog } from '../features/customer-financial/components/CancelDebtDialog';
import { CancelInstallmentPlanDialog } from '../features/customer-financial/components/CancelInstallmentPlanDialog';
import { EditInstallmentPlanDialog } from '../features/customer-financial/components/EditInstallmentPlanDialog';
import { RecordDebtPaymentDialog } from '../features/customer-financial/components/RecordDebtPaymentDialog';
import { RecordPlanPaymentDialog } from '../features/customer-financial/components/RecordPlanPaymentDialog';
import { VoidPaymentDialog } from '../features/customer-financial/components/VoidPaymentDialog';
import { DebtDetail, InstallmentPlanDetail } from '../features/customer-financial/types/customer-financial.types';
import { isFinancialAdmin } from '../features/customer-financial/utils/financial-auth';
import { GlobalAddObligationDialog } from '../features/financial-ledger/components/GlobalAddObligationDialog';
import { GlobalReceivePaymentDialog } from '../features/financial-ledger/components/GlobalReceivePaymentDialog';
import {
  countActiveAdvancedLedgerFilters,
  getLedgerMonthFilterValue,
  hasActiveLedgerFilters,
  hidesCompleted,
  LedgerFilterFields,
  resetLedgerFilters,
} from '../features/financial-ledger/components/LedgerFilters';
import { LedgerSummaryCards } from '../features/financial-ledger/components/LedgerSummaryCards';
import { LedgerTable } from '../features/financial-ledger/components/LedgerTable';
import { LedgerEmptyState, LedgerErrorState, LedgerLoadingState } from '../features/financial-ledger/components/LedgerStates';
import { financialLedgerQueryKeyPrefix, useFinancialLedger } from '../features/financial-ledger/hooks/useFinancialLedger';
import {
  FinancialLedgerDebtItem,
  FinancialLedgerFilters,
  FinancialLedgerPaymentItem,
  FinancialLedgerPlanItem,
  FinancialLedgerTypeFilter,
} from '../features/financial-ledger/types/financial-ledger.types';
import { ledgerTypeLabels } from '../features/financial-ledger/utils/ledger-labels';
import { fromLedgerFilters, linkedLedgerFilters, toLedgerFilters } from '../features/financial-ledger/utils/ledger-list';
import { businessLabels } from '../shared/labels/business-labels';

type Action =
  | { kind: 'add' }
  | { kind: 'receive' }
  | { kind: 'debt' | 'plan'; id: string; branchId?: string }
  | { kind: 'pay-debt' | 'cancel-debt'; row: FinancialLedgerDebtItem | DebtDetail }
  | { kind: 'pay-plan' | 'cancel-plan'; row: FinancialLedgerPlanItem | InstallmentPlanDetail }
  | { kind: 'edit-debt'; row: DebtDetail }
  | { kind: 'edit-plan'; row: InstallmentPlanDetail }
  | { kind: 'void'; row: FinancialLedgerPaymentItem }
  | null;

const types = Object.keys(ledgerTypeLabels) as FinancialLedgerTypeFilter[];

export const LedgerPage: React.FC = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canMutate = isFinancialAdmin(user?.role);
  const selection = useContext(BranchScopeContext)?.selection;
  const list = useListQuery({
    listKey: 'ledger', userId: user?.id,
    scope: { branch: selection ? headerForSelection(selection) ?? undefined : undefined, role: user?.role },
    defaults: { pageSize: 25 },
  });
  const [params, setParams] = useSearchParams();
  const linked = linkedLedgerFilters(params.get('view'), params.get('range'));
  // A link wins over what was saved, from the first request on.
  const filters = linked ? { ...toLedgerFilters(list.query), ...resetLedgerFilters({}), ...linked } : toLedgerFilters(list.query);
  const linkKey = params.toString();
  useEffect(() => {
    if (!linked) return;
    list.update(fromLedgerFilters(filters));
    setParams({}, { replace: true });
    // Only a new address matters: applying it again on every render would undo the user's own filters.
  }, [linkKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (next: FinancialLedgerFilters) => list.update(fromLedgerFilters(next));

  const [action, setAction] = useState<Action>(null);
  useRecordBranch(action && ('row' in action ? branchIdOf(action.row) : 'branchId' in action ? action.branchId : undefined));

  const { data, isLoading, isError, error, isPlaceholderData, refetch } = useFinancialLedger(filters);
  list.clampPage(data && !isPlaceholderData ? data.pagination.totalPages : undefined);
  const retry = () => { void refetch(); };
  // A save whose answer was lost still shows up once its dialog is closed.
  const close = () => {
    setAction(null);
    void queryClient.invalidateQueries({ queryKey: financialLedgerQueryKeyPrefix });
  };

  const includeCompleted = () => change({ ...filters, includeCompleted: true });
  const hidden = hidesCompleted(filters);
  const month = getLedgerMonthFilterValue(filters);
  const dates = !month && (filters.paymentFrom || filters.paymentTo)
    ? `Payments dated ${filters.paymentFrom ?? '…'}${filters.paymentTo === filters.paymentFrom ? '' : ` to ${filters.paymentTo ?? '…'}`}`
    : null;

  const panel = (
    <div className="space-y-3">
      {isError && data && !isRecordGone(error) && <RefreshFailed onRetry={retry} />}
      <TablePanel
        toolbar={<TableToolbar
          search={{
            value: filters.search ?? '', label: businessLabels.ledger.customerSearch, placeholder: 'Name or phone / الاسم أو الهاتف',
            onChange: (value) => change({ ...filters, search: value }),
          }}
          filter={{ content: <LedgerFilterFields filters={filters} onChange={change} />, active: countActiveAdvancedLedgerFilters(filters), className: 'w-72' }}
          actions={<>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={filters.includeCompleted ?? false} onChange={(event) => change({ ...filters, includeCompleted: event.target.checked })} />
              {businessLabels.ledger.includeCompleted}
            </label>
            {hasActiveLedgerFilters(filters) && <Button variant="link" onClick={() => change(resetLedgerFilters(filters))}>Clear</Button>}
          </>}
          onRefresh={retry}
        />}
        footer={data?.pagination.total ? (
          <>
            <p className="px-1 text-xs text-slate-500">{data.pagination.total} record{data.pagination.total === 1 ? '' : 's'}</p>
            <Pagination currentPage={data.pagination.page} totalPages={data.pagination.totalPages} onPageChange={list.setPage}
              pageSize={list.query.pageSize} onPageSizeChange={(pageSize) => list.update({ pageSize })} />
          </>
        ) : undefined}
      >
        {dates && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {dates}
            <Button variant="link" onClick={() => change({ ...filters, dueFrom: undefined, dueTo: undefined, paymentFrom: undefined, paymentTo: undefined })}>Clear dates</Button>
          </p>
        )}
        {!data && isLoading ? <LedgerLoadingState />
          : !data || (isError && isRecordGone(error)) ? <LedgerErrorState onRetry={retry} />
          : data.items.length === 0 ? <LedgerEmptyState filtered={hasActiveLedgerFilters(filters)} hidden={hidden} onIncludeCompleted={includeCompleted} />
          : (
            <>
              <LedgerTable
                items={data.items}
                canMutate={canMutate}
                onViewDebt={(row) => setAction({ kind: 'debt', id: row.id, branchId: row.branchId })}
                onViewPlan={(row) => setAction({ kind: 'plan', id: row.id, branchId: row.branchId })}
                onEditDebt={(row) => setAction({ kind: 'edit-debt', row: toDebtDetail(row) })}
                onEditPlan={(row) => setAction({ kind: 'edit-plan', row: toPlanDetail(row) })}
                onRecordDebtPayment={(row) => setAction({ kind: 'pay-debt', row })}
                onCancelDebt={(row) => setAction({ kind: 'cancel-debt', row })}
                onRecordPlanPayment={(row) => setAction({ kind: 'pay-plan', row })}
                onCancelPlan={(row) => setAction({ kind: 'cancel-plan', row })}
                onVoidPayment={(row) => setAction({ kind: 'void', row })}
              />
              {hidden && (
                <p className="px-1 text-xs text-slate-500">
                  {(filters.type ?? 'ALL') === 'ALL' ? 'Completed debts, plans and payments are hidden' : 'Completed debts and plans are hidden'} / الديون والخطط المكتملة مخفية. استخدم إظهار المكتمل لعرضها.
                </p>
              )}
            </>
          )}
      </TablePanel>
    </div>
  );

  // The details dialogs hand over to a form for the same record, which keeps its branch.
  const branch = action && 'branchId' in action ? action.branchId : undefined;
  const at = <T extends object>(row: T) => ({ branchId: branch, ...row });

  return (
    <div className="space-y-5">
      <PageHeader
        title={businessLabels.ledger.title}
        description="Global financial view for debts, installment plans, payments, and allocations."
        icon={<BookOpen />}
        actions={canMutate && <>
          <Button icon={<Plus />} onClick={() => setAction({ kind: 'add' })}>Add Obligation / إضافة التزام مالي</Button>
          <Button variant="secondary" icon={<WalletCards />} onClick={() => setAction({ kind: 'receive' })}>{businessLabels.financial.receivePayment}</Button>
        </>}
      />
      {data && !isRecordGone(error) && <LedgerSummaryCards summary={data.summary} />}
      <Tabs label="Ledger type" value={filters.type ?? 'ALL'} onChange={(type) => change({ ...filters, type: type as FinancialLedgerTypeFilter })}
        tabs={types.map((type) => ({ id: type, label: ledgerTypeLabels[type], content: panel }))} />

      <GuardedModal isOpen={action?.kind === 'add'} onClose={close} title="Add Obligation / إضافة التزام مالي" maxWidth="max-w-3xl">
        <GlobalAddObligationDialog onSuccess={close} />
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'receive'} onClose={close} title={businessLabels.financial.receivePayment} maxWidth="max-w-3xl">
        <GlobalReceivePaymentDialog onSuccess={close} />
      </GuardedModal>

      <Modal isOpen={action?.kind === 'debt'} onClose={close} title="Debt Details / تفاصيل الدين" maxWidth="max-w-4xl">
        {action?.kind === 'debt' && <>
          <RecordBranchLine branchId={action.branchId} />
          <DebtDetails
            debtId={action.id}
            canMutate={canMutate}
            onRecordPayment={(row) => setAction({ kind: 'pay-debt', row: at(row) })}
            onEditDebt={(row) => setAction({ kind: 'edit-debt', row: at(row) })}
            onCancelDebt={(row) => setAction({ kind: 'cancel-debt', row: at(row) })}
          />
        </>}
      </Modal>

      <Modal isOpen={action?.kind === 'plan'} onClose={close} title="Installment Plan Details / تفاصيل خطة التقسيط" maxWidth="max-w-5xl">
        {action?.kind === 'plan' && <>
          <RecordBranchLine branchId={action.branchId} />
          <InstallmentPlanDetails
            planId={action.id}
            canMutate={canMutate}
            onEditPlan={(row) => setAction({ kind: 'edit-plan', row: at(row) })}
            onRecordPayment={(row) => setAction({ kind: 'pay-plan', row: at(row) })}
            onCancelPlan={(row) => setAction({ kind: 'cancel-plan', row: at(row) })}
          />
        </>}
      </Modal>

      <GuardedModal isOpen={action?.kind === 'edit-debt'} onClose={close} title="Edit Debt / تعديل الدين" maxWidth="max-w-2xl">
        {action?.kind === 'edit-debt' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <EditDebtDialog customerId={action.row.customer.id} debt={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'edit-plan'} onClose={close} title="Edit Installment Plan / تعديل خطة التقسيط" maxWidth="max-w-2xl">
        {action?.kind === 'edit-plan' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <EditInstallmentPlanDialog customerId={action.row.customer.id} plan={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'pay-debt'} onClose={close} title="Record Debt Payment / تسجيل دفعة دين" maxWidth="max-w-2xl">
        {action?.kind === 'pay-debt' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <RecordDebtPaymentDialog customerId={customerOf(action.row)} debt={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'cancel-debt'} onClose={close} title="Cancel Debt / إلغاء الدين" maxWidth="max-w-xl">
        {action?.kind === 'cancel-debt' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <CancelDebtDialog customerId={customerOf(action.row)} debt={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'pay-plan'} onClose={close} title="Record Installment Payment / تسجيل دفعة قسط" maxWidth="max-w-2xl">
        {action?.kind === 'pay-plan' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <RecordPlanPaymentDialog customerId={customerOf(action.row)} plan={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'cancel-plan'} onClose={close} title="Cancel Installment Plan / إلغاء خطة التقسيط" maxWidth="max-w-xl">
        {action?.kind === 'cancel-plan' && <>
          <RecordBranchLine branchId={branchIdOf(action.row)} />
          <CancelInstallmentPlanDialog customerId={customerOf(action.row)} plan={action.row} onSuccess={close} />
        </>}
      </GuardedModal>

      <GuardedModal isOpen={action?.kind === 'void'} onClose={close} title="Void Payment / إبطال الدفعة" maxWidth="max-w-xl">
        {action?.kind === 'void' && action.row.customer && <>
          <RecordBranchLine branchId={action.row.branchId} />
          <VoidPaymentDialog
            customerId={action.row.customer.id}
            payment={{
              id: action.row.id,
              totalAmount: action.row.amount,
              currency: action.row.currency,
              paymentDate: action.row.paymentDate,
              paymentMethod: action.row.paymentMethod,
              reference: action.row.reference,
            }}
            sourceScreen="LEDGER"
            onSuccess={close}
          />
        </>}
      </GuardedModal>
    </div>
  );
};

/** Ledger rows and detail records both name their customer; the dialog types do not say so. */
const customerOf = (row: object) => (row as { customer: { id: string } }).customer.id;

function toDebtDetail(debt: FinancialLedgerDebtItem): DebtDetail {
  return {
    ...debt,
    calculatedStatus: debt.status,
    createdBy: { id: 'system', name: 'System', username: 'system' },
    cancellation: debt.cancellation ? { ...debt.cancellation, cancelledBy: null } : null,
    payments: [],
  };
}

function toPlanDetail(plan: FinancialLedgerPlanItem): InstallmentPlanDetail {
  return {
    ...plan,
    calculatedStatus: plan.status,
    createdBy: { id: 'system', name: 'System', username: 'system' },
    cancellation: plan.cancellation ? { ...plan.cancellation, cancelledBy: null } : null,
    schedule: [],
    payments: [],
  };
}
