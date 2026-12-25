import React from 'react';
import { useDebtDetail } from '../hooks/useCustomerFinancialSummary';
import { DebtDetail, RecentFinancialPayment } from '../types/customer-financial.types';
import { formatBusinessDate, formatDateTime, formatMoney } from '../utils/financial-format';
import { canCancelDebt, canRecordDebtPayment } from '../utils/financial-auth';
import { FinancialErrorState } from './FinancialErrorState';
import { FinancialStatusBadge } from './FinancialStatusBadge';
import { RecentPaymentsList } from './RecentPaymentsList';
import { isRecordGone } from '../../../lib/record-gone';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';

interface DebtDetailsProps {
  debtId: string | null;
  canMutate?: boolean;
  canRecord?: boolean;
  onEditDebt?: (debt: DebtDetail) => void;
  onRecordPayment?: (debt: DebtDetail) => void;
  onCancelDebt?: (debt: DebtDetail) => void;
  onVoidPayment?: (payment: RecentFinancialPayment) => void;
  onEditPayment?: (payment: RecentFinancialPayment) => void;
}

export const DebtDetails: React.FC<DebtDetailsProps> = ({
  debtId,
  canMutate = false,
  canRecord = canMutate,
  onEditDebt,
  onRecordPayment,
  onCancelDebt,
  onVoidPayment,
  onEditPayment,
}) => {
  const { data: debt, isLoading, isError, error, refetch } = useDebtDetail(debtId);

  if (isLoading) {
    return <div className="py-8 text-center text-sm text-slate-500">Loading debt details...</div>;
  }

  if (!debt || isRecordGone(error)) {
    return (
      <FinancialErrorState
        message="Debt details could not be loaded."
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {isError && <RefreshFailed onRetry={() => void refetch()} />}
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h3 className="user-text text-lg font-semibold text-slate-900" dir="auto">{debt.description}</h3>
          {debt.kind === 'PREPAID_PURCHASE' && <span className="inline-flex rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-600/20">Prepaid purchase</span>}
          <FinancialStatusBadge type="debt" status={debt.calculatedStatus} />
        </div>
        <p className="text-sm text-slate-500">Created {formatDateTime(debt.createdAt)} by {debt.createdBy.name}</p>
        {(canMutate || canRecord) && (
          <div className="mt-4 flex flex-wrap gap-2">
            {canMutate && onEditDebt && (
              <button
                type="button"
                onClick={() => onEditDebt(debt)}
                className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              >
                Edit
              </button>
            )}
            {canRecord && canRecordDebtPayment(debt.calculatedStatus) && onRecordPayment && (
              <button
                type="button"
                onClick={() => onRecordPayment(debt)}
                className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              >
                Record payment
              </button>
            )}
            {canMutate && onCancelDebt && canCancelDebt(debt.calculatedStatus, debt.totalPaid, debt.kind) && (
              <button
                type="button"
                onClick={() => onCancelDebt(debt)}
                title="Cancel this record while preserving payment and audit history."
                className="rounded-md border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500/30"
              >
                {debt.kind === 'PREPAID_PURCHASE' ? 'Cancel pre-paid' : 'Delete debt'}
              </button>
            )}
            {onCancelDebt &&
              !canCancelDebt(debt.calculatedStatus, debt.totalPaid, debt.kind) &&
              debt.totalPaid !== '0.00' && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                Void or reverse payments before deleting this debt.
              </p>
            )}
          </div>
        )}
      </div>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DetailTerm label="Original amount" value={formatMoney(debt.originalAmount, debt.currency)} />
        <DetailTerm label="Total paid" value={formatMoney(debt.totalPaid, debt.currency)} />
        <DetailTerm
          label={debt.kind === 'PREPAID_PURCHASE' ? 'Admin debt' : 'Remaining balance'}
          value={formatMoney(debt.kind === 'PREPAID_PURCHASE' ? debt.adminDebt : debt.remainingBalance, debt.currency)}
          tone={debt.kind === 'PREPAID_PURCHASE' ? 'liability' : 'default'}
        />
        <DetailTerm label={debt.kind === 'PREPAID_PURCHASE' ? 'Item state' : 'Due date'} value={debt.kind === 'PREPAID_PURCHASE' ? 'Reserved' : formatBusinessDate(debt.dueDate)} />
      </dl>

      {debt.notes && (
        <div>
          <h4 className="text-sm font-semibold text-slate-700">Notes</h4>
          <p className="user-text-pre mt-1 text-sm text-slate-600" dir="auto">{debt.notes}</p>
        </div>
      )}

      {debt.cancellation && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
          Cancelled {formatDateTime(debt.cancellation.cancelledAt)}
          {debt.cancellation.cancelledBy ? ` by ${debt.cancellation.cancelledBy.name}` : ''}
          {debt.cancellation.reason ? <span className="user-text" dir="auto">: {debt.cancellation.reason}</span> : ''}
        </div>
      )}

      <RecentPaymentsList
        payments={debt.payments}
        currency={debt.currency}
        canMutate={canMutate}
        onVoidPayment={onVoidPayment}
        onEditPayment={onEditPayment}
      />
    </div>
  );
};

const DetailTerm: React.FC<{
  label: string;
  value: string;
  tone?: 'default' | 'liability';
}> = ({ label, value, tone = 'default' }) => (
  <div className="rounded-lg border border-slate-200 bg-white p-4">
    <dt className="text-sm font-medium text-slate-500">{label}</dt>
    <dd className={`mt-1 text-base font-semibold ${tone === 'liability' ? 'text-red-700' : 'text-slate-900'}`}>{value}</dd>
  </div>
);
