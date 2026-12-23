import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { OverdueFinancialItem } from '../types/customer-financial.types';
import { formatBusinessDate, formatMoney } from '../utils/financial-format';
import { itemTypeLabels } from '../utils/financial-labels';
import { FinancialEmptyState } from './FinancialEmptyState';
import { englishLabel } from '../../../shared/labels/business-labels';
import { Table } from '../../../components/ui/Table';

interface OverdueItemsListProps {
  items: OverdueFinancialItem[];
  onOpenDebt?: (debtId: string) => void;
  onOpenPlan?: (planId: string) => void;
}

export const OverdueItemsList: React.FC<OverdueItemsListProps> = ({ items, onOpenDebt, onOpenPlan }) => {
  if (items.length === 0) {
    return (
      <FinancialEmptyState
        title="No overdue items"
        description="The customer has no overdue debts or installments."
      />
    );
  }

  return (
    <section aria-labelledby="overdue-items-heading">
      <div className="mb-4 flex items-center gap-2">
        <AlertTriangle className="h-5 w-5 text-red-600" aria-hidden="true" />
        <h2 id="overdue-items-heading" className="text-lg font-semibold text-slate-900">
          Overdue items
        </h2>
      </div>
      <Table
        data={items}
        keyExtractor={(item) => `${item.type}-${item.obligationId}`}
        columns={[
          { header: 'Type', accessor: (item) => (
            <>
              <span className="font-medium text-red-700">{englishLabel(itemTypeLabels[item.type])}</span>
            </>
          ) },
          { header: 'Description', accessor: (item) => (
            <>
              <span className="user-text text-slate-900" dir="auto">{item.description}</span>
            </>
          ) },
          { header: 'Due date', accessor: (item) => (
            <>
              {formatBusinessDate(item.dueDate)}
            </>
          ) },
          { header: 'Remaining', align: 'end', accessor: (item) => (
            <>
              <span className="font-semibold text-slate-900">{formatMoney(item.remainingAmount)}</span>
            </>
          ) },
          { header: 'Overdue', accessor: (item) => (
            <>
              {item.daysOverdue} day{item.daysOverdue === 1 ? '' : 's'}
            </>
          ) },
          { header: 'Action', align: 'end', accessor: (item) => (
            <>
              {item.type === 'DEBT' ? (
                    <button
                      type="button"
                      onClick={() => onOpenDebt?.(item.obligationId)}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    >
                      View
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => item.planId && onOpenPlan?.(item.planId)}
                      disabled={!item.planId}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      View plan
                    </button>
                  )}
            </>
          ) },
        ]}
      />
    </section>
  );
};
