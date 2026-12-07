import { Link, useSearchParams } from 'react-router-dom';
import { FollowUpFilters } from '../features/collections/FollowUp';
import { collectionFilters, defaultCollectionFilter, type CollectionFilter } from '../features/collections/collections.api';
import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, UserCheck, UserX } from 'lucide-react';
import { Modal } from '../components/ui/Modal';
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
} from '../features/receivables/types/receivables.types';
import { hasActiveReceivableFilters } from '../features/receivables/utils/receivables-query';
import { branchIdOf, useRecordBranch } from '../features/branches/scope/branch-ui';

const emptyTierCounts = {
  NO_ACTIVITY: 0,
  CURRENT: 0,
  WATCH: 0,
  LATE: 0,
  SEVERE: 0,
  CRITICAL: 0,
};

const reportLink = 'inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600';

export const AccountsReceivablePage: React.FC = () => {
  const [params] = useSearchParams();
  const initialFollowUp = params.get('followUp');
  const hasInitial = collectionFilters.some(([key]) => key === initialFollowUp);
  const decided = useRef(hasInitial);
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canMutate = isFinancialAdmin(user?.role);
  const [filters, setFilters] = useState<ReceivableFilters>({
    followUp: hasInitial ? initialFollowUp as CollectionFilter : undefined,
    tier: [],
    onlyWithBalance: false,
    includeInactive: false,
    page: 1,
    limit: 25,
    sortBy: 'standing',
    sortOrder: 'desc',
  });
  const [customerForPayment, setCustomerForPayment] = useState<ReceivableCustomer | null>(null);
  useRecordBranch(branchIdOf(customerForPayment));
  const { expandedRows, toggleRow } = useExpandedRows();

  const { data, isLoading, isError, refetch } = useReceivables(filters);

  useEffect(() => {
    if (!data || decided.current) return;
    decided.current = true;
    const selected = defaultCollectionFilter(data.followUpCounts?.contactToday ?? 0, filters.followUp);
    if (selected) setFilters(current => ({ ...current, followUp: selected, page: 1 }));
  }, [data, filters.followUp]);

  const goToPage = (page: number) => setFilters((current) => ({ ...current, page }));

  const handleSort = (sortBy: ReceivableSortBy) => {
    setFilters((current) => {
      if (current.sortBy === sortBy) {
        return { ...current, sortOrder: current.sortOrder === 'asc' ? 'desc' : 'asc', page: 1 };
      }
      return { ...current, sortBy, sortOrder: sortBy === 'name' ? 'asc' : 'desc', page: 1 };
    });
  };

  // Keep the row's branch with the customer so the payment is written to that branch.
  const openPaymentDialog = (item: ReceivableItem) =>
    setCustomerForPayment({ ...item.customer, branchId: item.branchId } as ReceivableCustomer);

  const closePaymentDialogAndRefresh = () => {
    setCustomerForPayment(null);
    void queryClient.invalidateQueries({ queryKey: receivablesQueryKeyPrefix });
  };

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900">Accounts Receivable</h1>
          <p className="mt-1 text-sm text-slate-500">
            Payment standing for every customer — who owes, who pays, and who is falling behind.
          </p>
        </div>
        <nav aria-label="Monthly collection reports" className="flex shrink-0 flex-wrap gap-2">
          <Link to="/reports/customers-paid" className={reportLink}>
            <UserCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            Customers who paid
          </Link>
          <Link to="/reports/customers-not-paid" className={reportLink}>
            <UserX className="h-4 w-4 text-red-600" aria-hidden="true" />
            Customers who did not pay
          </Link>
        </nav>
      </div>

      {isLoading && !data ? (
        <ReceivablesLoadingState />
      ) : isError || !data ? (
        <ReceivablesErrorState
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <>
          <ReceivablesSummaryCards summary={data.summary} paidCount={data.paidCount} />
          {!filters.paid && <FollowUpFilters counts={data.followUpCounts} selected={filters.followUp} onChange={followUp => { decided.current = true; setFilters(current => ({ ...current, followUp, page: 1 })); }} />}
          <ReceivablesFilters
            filters={filters}
            tierCounts={data.tierCounts ?? emptyTierCounts}
            paidCount={data.paidCount}
            onChange={setFilters}
          />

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

          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
            <p>
              Page {data.pagination.page} of {Math.max(data.pagination.totalPages, 1)} ·{' '}
              {data.pagination.total} customer{data.pagination.total === 1 ? '' : 's'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => goToPage(Math.max(1, data.pagination.page - 1))}
                disabled={data.pagination.page <= 1}
                className="inline-flex items-center rounded-md border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                Previous
              </button>
              <button
                type="button"
                onClick={() =>
                  goToPage(Math.min(data.pagination.totalPages, data.pagination.page + 1))
                }
                disabled={data.pagination.page >= data.pagination.totalPages}
                className="inline-flex items-center rounded-md border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
                <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(customerForPayment)}
        onClose={() => setCustomerForPayment(null)}
        title="Receive payment"
        maxWidth="max-w-3xl"
      >
        {customerForPayment && (
          <GlobalReceivePaymentDialog
            initialCustomer={{
              id: customerForPayment.id,
              name: customerForPayment.name,
              phone: customerForPayment.phone,
            }}
            onSuccess={closePaymentDialogAndRefresh}
          />
        )}
      </Modal>
    </div>
  );
};
