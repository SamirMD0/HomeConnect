import { Link, useSearchParams } from 'react-router-dom';
import { businessToday, FollowUpFilters } from '../features/collections/FollowUp';
import { collectionFilters, defaultCollectionFilter, type CollectionFilter } from '../features/collections/collections.api';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UserCheck, UserX, Wallet } from 'lucide-react';
import { buttonClasses } from '../components/ui/Button';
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
import { GlobalReceivePaymentDialog } from '../features/financial-ledger/components/GlobalReceivePaymentDialog';
import { useExpandedRows } from '../features/financial-ledger/hooks/useExpandedRows';
import {
  ReceivablesFilters,
  resetReceivableFilters,
} from '../features/receivables/components/ReceivablesFilters';
import {
  ReceivablesEmptyState,
  ReceivablesErrorState,
  ReceivablesLoadingState,
} from '../features/receivables/components/ReceivablesStates';
import { ReceivablesSummaryCards } from '../features/receivables/components/ReceivablesSummaryCards';
import { ReceivablesTable } from '../features/receivables/components/ReceivablesTable';
import {
  receivablesQueryKeyPrefix,
  useReceivables,
} from '../features/receivables/hooks/useReceivables';
import {
  ReceivableCustomer,
  ReceivableFilters,
  ReceivableItem,
  ReceivableSortBy,
  ReceivableTier,
} from '../features/receivables/types/receivables.types';
import { hasActiveReceivableFilters } from '../features/receivables/utils/receivables-query';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../features/branches/scope/branch-ui';

const emptyTierCounts = {
  NO_ACTIVITY: 0,
  CURRENT: 0,
  WATCH: 0,
  LATE: 0,
  SEVERE: 0,
  CRITICAL: 0,
};

const flag = (on: boolean | undefined) => (on ? '1' : '');

export const AccountsReceivablePage: React.FC = () => {
  const [params] = useSearchParams();
  const initialFollowUp = params.get('followUp');
  const hasInitial = collectionFilters.some(([key]) => key === initialFollowUp);
  const { user } = useAuth();
  const selection = useContext(BranchScopeContext)?.selection;
  const queryClient = useQueryClient();
  const canMutate = isFinancialAdmin(user?.role);
  const list = useListQuery({
    listKey: 'receivables',
    userId: user?.id,
    scope: { branch: selection?.kind === 'branch' ? selection.branchId : selection?.kind, role: user?.role },
    defaults: { sort: 'standing', direction: 'desc', pageSize: 25 },
  });
  const today = businessToday();
  // Filters are kept for the shop's day. A new day, or a link's ?followUp, starts clean.
  const [startingClean, setStartingClean] = useState(hasInitial || list.query.filters.day !== today);
  const saved: Record<string, string> = startingClean ? {} : list.query.filters;
  const filters: ReceivableFilters = {
    followUp: (startingClean && hasInitial ? initialFollowUp : saved.followUp || undefined) as CollectionFilter | undefined,
    search: (!startingClean && list.query.search) || undefined,
    month: saved.month || undefined,
    tier: (saved.tier ? saved.tier.split(',') : []) as ReceivableTier[],
    paid: saved.paid === '1',
    onlyWithBalance: saved.onlyWithBalance === '1',
    includeInactive: saved.includeInactive === '1',
    page: startingClean ? 1 : list.query.page,
    limit: list.query.pageSize,
    sortBy: list.query.sort as ReceivableSortBy,
    sortOrder: list.query.direction,
  };
  const [customerForPayment, setCustomerForPayment] = useState<ReceivableCustomer | null>(null);
  useRecordBranch(branchIdOf(customerForPayment));
  const { expandedRows, toggleRow } = useExpandedRows();

  const { data, isLoading, isError, error, isPlaceholderData, refetch } = useReceivables(filters);

  // Every change starts again from page one.
  const setFilters = (next: ReceivableFilters, decided = true) =>
    list.update({
      search: next.search ?? '',
      sort: next.sortBy ?? 'standing',
      direction: next.sortOrder ?? 'desc',
      pageSize: next.limit ?? 25,
      filters: {
        followUp: next.followUp ?? '',
        month: next.month ?? '',
        tier: (next.tier ?? []).join(','),
        paid: flag(next.paid),
        onlyWithBalance: flag(next.onlyWithBalance),
        includeInactive: flag(next.includeInactive),
        day: today,
        // A filter was picked today; never move the user off it.
        decided: flag(decided),
      },
    });

  useEffect(() => {
    if (!startingClean) return;
    setFilters(filters, hasInitial);
    setStartingClean(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startingClean]);

  // Looked at once per visit, so the list never moves while someone is working in it.
  const checkedToday = useRef(false);

  useEffect(() => {
    if (!data || startingClean || checkedToday.current) return;
    checkedToday.current = true;
    if (saved.decided === '1') return;
    const selected = defaultCollectionFilter(data.followUpCounts?.contactToday ?? 0, filters.followUp);
    if (selected) setFilters({ ...filters, followUp: selected });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, startingClean, saved.decided]);

  const { clampPage } = list;
  const totalPages = isPlaceholderData ? undefined : data?.pagination.totalPages;
  useEffect(() => {
    clampPage(totalPages);
  }, [clampPage, totalPages]);

  const handleSort = (sortBy: ReceivableSortBy) => {
    if (filters.sortBy === sortBy) {
      setFilters({ ...filters, sortOrder: filters.sortOrder === 'asc' ? 'desc' : 'asc' });
      return;
    }
    setFilters({ ...filters, sortBy, sortOrder: sortBy === 'name' ? 'asc' : 'desc' });
  };

  // Keep the row's branch with the customer so the payment is written to that branch.
  const openPaymentDialog = (item: ReceivableItem) =>
    setCustomerForPayment({ ...item.customer, branchId: item.branchId } as ReceivableCustomer);

  const closePaymentDialogAndRefresh = () => {
    setCustomerForPayment(null);
    void queryClient.invalidateQueries({ queryKey: receivablesQueryKeyPrefix });
  };

  const retry = () => {
    void refetch();
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Accounts Receivable"
        icon={<Wallet />}
        description="Payment standing for every customer — who owes, who pays, and who is falling behind."
        actions={
          <nav aria-label="Monthly collection reports" className="flex flex-wrap gap-2">
            <Link to="/reports/customers-paid" className={buttonClasses('secondary')}>
              <UserCheck className="size-4 text-emerald-600" aria-hidden="true" />
              Customers who paid
            </Link>
            <Link to="/reports/customers-not-paid" className={buttonClasses('secondary')}>
              <UserX className="size-4 text-red-600" aria-hidden="true" />
              Customers who did not pay
            </Link>
          </nav>
        }
      />

      {isLoading && !data ? (
        <ReceivablesLoadingState />
      ) : !data || isRecordGone(error) ? (
        <ReceivablesErrorState onRetry={retry} />
      ) : (
        <>
          {isError && <RefreshFailed onRetry={retry} />}
          <ReceivablesSummaryCards summary={data.summary} paidCount={data.paidCount} />
          {!filters.paid && <FollowUpFilters counts={data.followUpCounts} selected={filters.followUp} onChange={followUp => setFilters({ ...filters, followUp })} />}
          <TablePanel
            toolbar={
              <ReceivablesFilters
                filters={filters}
                tierCounts={data.tierCounts ?? emptyTierCounts}
                paidCount={data.paidCount}
                onChange={setFilters}
                onRefresh={retry}
              />
            }
            footer={
              <div className="space-y-1">
                <p className="px-1 text-sm text-slate-600">
                  {data.pagination.total} customer{data.pagination.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  currentPage={data.pagination.page}
                  totalPages={Math.max(data.pagination.totalPages, 1)}
                  onPageChange={list.setPage}
                  pageSize={list.query.pageSize}
                  onPageSizeChange={(pageSize) => list.update({ pageSize })}
                />
              </div>
            }
          >
            {data.items.length === 0 ? (
              <ReceivablesEmptyState
                filtered={hasActiveReceivableFilters(filters)}
                onClearFilters={() => setFilters(resetReceivableFilters(filters))}
              />
            ) : (
              <ReceivablesTable
                items={data.items}
                canMutate={canMutate}
                sortBy={filters.sortBy ?? 'standing'}
                sortOrder={filters.sortOrder ?? 'desc'}
                expandedRows={expandedRows}
                onToggleRow={toggleRow}
                onSort={handleSort}
                onRecordPayment={openPaymentDialog}
              />
            )}
          </TablePanel>
        </>
      )}

      <GuardedModal
        isOpen={Boolean(customerForPayment)}
        onClose={() => setCustomerForPayment(null)}
        title="Receive payment"
        maxWidth="max-w-3xl"
      >
        {customerForPayment && (
          <>
            <RecordBranchLine branchId={branchIdOf(customerForPayment)} />
            <GlobalReceivePaymentDialog
              initialCustomer={{
                id: customerForPayment.id,
                name: customerForPayment.name,
                phone: customerForPayment.phone,
              }}
              onSuccess={closePaymentDialogAndRefresh}
            />
          </>
        )}
      </GuardedModal>
    </div>
  );
};
