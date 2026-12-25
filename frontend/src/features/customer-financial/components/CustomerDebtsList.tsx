import React from 'react';
import { DebtSummaryItem } from '../types/customer-financial.types';
import { formatBusinessDate, formatDateTime, formatMoney } from '../utils/financial-format';
import { canCancelDebt, canRecordDebtPayment } from '../utils/financial-auth';
import { FinancialEmptyState } from './FinancialEmptyState';
import { FinancialStatusBadge } from './FinancialStatusBadge';
import { Table, titleColumn } from '../../../components/ui';

interface CustomerDebtsListProps {
  debts: DebtSummaryItem[];
  onOpenDebt: (debtId: string) => void;
  canMutate?: boolean;
  canRecord?: boolean;
  onRecordPayment?: (debt: DebtSummaryItem) => void;
  onCancelDebt?: (debt: DebtSummaryItem) => void;
  onEditDebt?: (debt: DebtSummaryItem) => void;
}

export const CustomerDebtsList: React.FC<CustomerDebtsListProps> = ({
  debts,
  onOpenDebt,
  canMutate = false,
  canRecord = canMutate,
  onRecordPayment,
  onCancelDebt,
  onEditDebt,
}) => {
  if (debts.length === 0) {
    return (
      <FinancialEmptyState
        title="No invoices"
        description="This customer has no open or past invoices. Deposits for items awaiting delivery are on the Deposits tab."
      />
    );
  }

  return (
    <section aria-labelledby="customer-debts-heading">
      <h2 id="customer-debts-heading" className="mb-4 text-lg font-semibold text-slate-900">
        Invoices</h2>
      <Table
        data={debts}
        keyExtractor={(debt) => debt.id}
        columns={[
          titleColumn<DebtSummaryItem>({ header: 'Invoice', text: (debt) => debt.description, name: (debt) => (
            <p className="user-text font-medium text-slate-900" dir="auto">{debt.description}</p>
          ), note: (debt) => (
            <>
                  {debt.kind === 'PREPAID_PURCHASE' && (
                    <span className="mt-1 inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-600/20">
                      Deposit</span>
                  )}
                  {debt.cancellation && (
                    <p className="user-text mt-1 text-xs text-slate-500" dir="auto">Cancelled: {debt.cancellation.reason || 'No reason recorded'}</p>
                  )}
            </>
          ) }),
          { header: 'Amount', align: 'end', accessor: (debt) => (
            <>
              {formatMoney(debt.originalAmount, debt.currency)}
            </>
          ) },
          { header: 'Paid', align: 'end', accessor: (debt) => (
            <>
              {formatMoney(debt.totalPaid, debt.currency)}
            </>
          ) },
          { header: 'Balance due', align: 'end', accessor: (debt) => (
            <>
              <span className={`font-semibold ${debt.kind === 'PREPAID_PURCHASE' ? 'text-red-700' : 'text-slate-900'}`}>{formatMoney(debt.kind === 'PREPAID_PURCHASE' ? debt.adminDebt : debt.remainingBalance, debt.currency)}</span>
            </>
          ) },
          { header: 'Due date', accessor: (debt) => (
            <>
              {debt.kind === 'PREPAID_PURCHASE' ? 'Reserved' : formatBusinessDate(debt.dueDate)}
            </>
          ) },
          { header: 'Status', accessor: (debt) => (
            <>
              <FinancialStatusBadge type="debt" status={debt.calculatedStatus} />
            </>
          ) },
          { header: 'Created', accessor: (debt) => (
            <>
              {formatDateTime(debt.createdAt)}
            </>
          ) },
          { header: 'Action', align: 'end', accessor: (debt) => (
            <>
              <div className="flex flex-wrap justify-end gap-2">
                    {canMutate && debt.calculatedStatus !== 'CANCELLED' && onEditDebt && (
                      <button
                        type="button"
                        onClick={() => onEditDebt(debt)}
                        className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      >
                        Edit
                      </button>
                    )}
                    {canRecord && canRecordDebtPayment(debt.calculatedStatus) && onRecordPayment && (
                      <button
                        type="button"
                        onClick={() => onRecordPayment(debt)}
                        className="rounded-md border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      >
                        Payment
                      </button>
                    )}
                    {canMutate && canCancelDebt(debt.calculatedStatus, debt.totalPaid, debt.kind) && onCancelDebt && (
                      <button
                        type="button"
                        onClick={() => onCancelDebt(debt)}
                        className="rounded-md border border-amber-200 px-3 py-1.5 text-sm font-medium text-amber-700 hover:bg-amber-50 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                      >
                        {debt.kind === 'PREPAID_PURCHASE' ? 'Cancel pre-paid' : 'Cancel'}
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => onOpenDebt(debt.id)}
                    className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  >
                    View
                  </button>
                  </div>
            </>
          ) },
        ]}
      />
    </section>
  );
};
