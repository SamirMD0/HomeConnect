import React, { useContext, useEffect, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Pagination } from '../components/ui/Pagination';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { TablePanel } from '../components/ui/TableToolbar';
import { useListQuery } from '../components/ui/useListQuery';
import { BranchScopeContext } from '../features/branches/scope/BranchScopeProvider';
import { isRecordGone } from '../lib/record-gone';
import { GuardedModal } from '../components/ui/GuardedModal';
import { useAuth } from '../hooks/useAuth';
import { isFinancialAdmin } from '../features/customer-financial/utils/financial-auth';
import { PrepaidFilters } from '../features/prepaid/components/PrepaidFilters';
import { PrepaidSummaryCards } from '../features/prepaid/components/PrepaidSummaryCards';
import { PrepaidTable } from '../features/prepaid/components/PrepaidTable';
import {
  PrepaidEmptyState,
  PrepaidErrorState,
  PrepaidLoadingState,
} from '../features/prepaid/components/PrepaidStates';
import { DeliverPrepaidDialog } from '../features/prepaid/components/DeliverPrepaidDialog';
import { RevertPrepaidDeliveryDialog } from '../features/prepaid/components/RevertPrepaidDeliveryDialog';
import { PrepaidDetailsDialog } from '../features/prepaid/components/PrepaidDetailsDialog';
import { EditPrepaidPurchaseDialog } from '../features/prepaid/components/EditPrepaidPurchaseDialog';
import { RecordDebtPaymentDialog } from '../features/customer-financial/components/RecordDebtPaymentDialog';
import { CancelDebtDialog } from '../features/customer-financial/components/CancelDebtDialog';
import { ConvertPrepaidDialog } from '../features/prepaid/components/ConvertPrepaidDialog';
import { usePrepaidPurchases } from '../features/prepaid/hooks/usePrepaidPurchases';
import {
  PrepaidFilters as PrepaidFiltersType,
  PrepaidPurchase,
} from '../features/prepaid/types/prepaid.types';
import { defaultPrepaidFilters } from '../features/prepaid/utils/prepaid-query';
import { toPrepaidPaymentTarget } from '../features/prepaid/utils/prepaid-payment-target';
import { businessLabels } from '../shared/labels/business-labels';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../features/branches/scope/branch-ui';

export const PrepaidPurchasesPage: React.FC = () => {
  const { user } = useAuth();
  const canMutate = isFinancialAdmin(user?.role);
  const selection = useContext(BranchScopeContext)?.selection;

  const list = useListQuery({
    listKey: 'prepaid',
    userId: user?.id,
    scope: { branch: selection?.kind === 'branch' ? selection.branchId : selection?.kind, role: user?.role },
    defaults: { sort: 'createdAt', direction: 'desc', pageSize: 25 },
  });
  const filters: PrepaidFiltersType = {
    ...defaultPrepaidFilters,
    status: (list.query.filters.status || 'PENDING') as PrepaidFiltersType['status'],
    fullyPaidOnly: list.query.filters.fullyPaidOnly === '1',
    search: list.query.search || undefined,
    dateFrom: list.query.dateFrom || undefined,
    dateTo: list.query.dateTo || undefined,
    sortBy: list.query.sort as PrepaidFiltersType['sortBy'],
    sortOrder: list.query.direction,
    page: list.query.page,
    pageSize: list.query.pageSize,
  };
  const setFilters = (next: PrepaidFiltersType) =>
    list.update({
      search: next.search ?? '',
      dateFrom: next.dateFrom ?? '',
      dateTo: next.dateTo ?? '',
      sort: next.sortBy ?? 'createdAt',
      direction: next.sortOrder ?? 'desc',
      filters: { status: next.status ?? 'PENDING', fullyPaidOnly: next.fullyPaidOnly ? '1' : '' },
    });

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [deliverTarget, setDeliverTarget] = useState<PrepaidPurchase | null>(null);
  const [convertTarget, setConvertTarget] = useState<PrepaidPurchase | null>(null);
  const [revertTarget, setRevertTarget] = useState<PrepaidPurchase | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<PrepaidPurchase | null>(null);
  const [editTarget, setEditTarget] = useState<PrepaidPurchase | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<PrepaidPurchase | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PrepaidPurchase | null>(null);
  const recordBranch = branchIdOf(deliverTarget ?? convertTarget ?? revertTarget ?? editTarget ?? paymentTarget ?? cancelTarget ?? detailsTarget);
  useRecordBranch(recordBranch);

  const { data, isLoading, isError, error, isPlaceholderData, refetch } = usePrepaidPurchases(filters);

  const { clampPage } = list;
  const totalPages = isPlaceholderData ? undefined : data?.pagination.totalPages;
  useEffect(() => {
    clampPage(totalPages);
  }, [clampPage, totalPages]);

  const closeDialogs = () => {
    setDeliverTarget(null);
    setConvertTarget(null);
    setRevertTarget(null);
    setDetailsTarget(null);
    setEditTarget(null);
    setPaymentTarget(null);
    setCancelTarget(null);
  };

  const finishMutation = () => {
    closeDialogs();
    void refetch();
  };

  const openFromDetails = (
    target: PrepaidPurchase,
    setter: React.Dispatch<React.SetStateAction<PrepaidPurchase | null>>
  ) => {
    setDetailsTarget(null);
    setter(target);
  };

  const retry = () => {
    void refetch();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={businessLabels.prepaid.title}
        icon={<HandCoins />}
        description="Items paid for but not yet handed to the customer. The amount shown is what the business owes."
      />

      {isLoading && <PrepaidLoadingState />}
      {isError && (data && !isRecordGone(error) ? <RefreshFailed onRetry={retry} /> : <PrepaidErrorState onRetry={retry} />)}

      {data && !isRecordGone(error) && (
        <>
          <PrepaidSummaryCards summary={data.summary} />
          <TablePanel
            toolbar={<PrepaidFilters filters={filters} onChange={setFilters} onRefresh={retry} />}
            footer={
              <div className="space-y-1">
                <p className="px-1 text-sm text-slate-600">
                  {data.pagination.total} record{data.pagination.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  currentPage={data.pagination.page}
                  totalPages={Math.max(1, data.pagination.totalPages)}
                  onPageChange={list.setPage}
                  pageSize={list.query.pageSize}
                  onPageSizeChange={(pageSize) => list.update({ pageSize })}
                />
              </div>
            }
          >
            {data.items.length === 0 ? (
              <PrepaidEmptyState />
            ) : (
              <PrepaidTable
                items={data.items}
                canMutate={canMutate}
                openMenuKey={openMenuKey}
                onOpenMenuChange={setOpenMenuKey}
                onDeliver={setDeliverTarget}
                onConvert={setConvertTarget}
                onRevertDelivery={setRevertTarget}
                onViewDetails={setDetailsTarget}
                onEdit={setEditTarget}
                onRecordPayment={setPaymentTarget}
                onCancel={setCancelTarget}
              />
            )}
          </TablePanel>
        </>
      )}

      <GuardedModal
        isOpen={Boolean(deliverTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.markDelivered}
        maxWidth="max-w-lg"
      >
        {deliverTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <DeliverPrepaidDialog item={deliverTarget} onSuccess={closeDialogs} />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(convertTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.convert}
        maxWidth="max-w-lg"
      >
        {convertTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <ConvertPrepaidDialog item={convertTarget} onSuccess={(converted) => {
            closeDialogs();
            setDetailsTarget(converted);
          }} />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(revertTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.revertDelivery}
        maxWidth="max-w-lg"
      >
        {revertTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <RevertPrepaidDeliveryDialog item={revertTarget} onSuccess={closeDialogs} />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(detailsTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.viewDetails}
        maxWidth="max-w-lg"
      >
        {detailsTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <PrepaidDetailsDialog
            item={detailsTarget}
            canMutate={canMutate}
            onEdit={() => openFromDetails(detailsTarget, setEditTarget)}
            onRecordPayment={() => openFromDetails(detailsTarget, setPaymentTarget)}
            onCancel={() => openFromDetails(detailsTarget, setCancelTarget)}
          />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(editTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.editPurchase}
        maxWidth="max-w-lg"
      >
        {editTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <EditPrepaidPurchaseDialog item={editTarget} onSuccess={finishMutation} />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(paymentTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.recordPayment}
        maxWidth="max-w-lg"
      >
        {paymentTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <RecordDebtPaymentDialog
            customerId={paymentTarget.customer.id}
            debt={toPrepaidPaymentTarget(paymentTarget)}
            contextVariant="prepaid"
            onSuccess={finishMutation}
          />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(cancelTarget)}
        onClose={closeDialogs}
        title={businessLabels.prepaid.cancelPurchase}
        maxWidth="max-w-lg"
      >
        {cancelTarget && (
          <>
          <RecordBranchLine branchId={recordBranch} />
          <CancelDebtDialog
            customerId={cancelTarget.customer.id}
            debt={toPrepaidPaymentTarget(cancelTarget)}
            onSuccess={finishMutation}
          />
          </>
        )}
      </GuardedModal>
    </div>
  );
};

export default PrepaidPurchasesPage;
