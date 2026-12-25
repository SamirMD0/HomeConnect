import React from 'react';
import { InstallmentPlanSummaryItem } from '../types/customer-financial.types';
import { formatBusinessDate, formatDateTime, formatMoney } from '../utils/financial-format';
import {
  canCancelInstallmentPlan,
  canRecordInstallmentPlanPayment,
} from '../utils/financial-auth';
import { FinancialEmptyState } from './FinancialEmptyState';
import { FinancialStatusBadge } from './FinancialStatusBadge';
import { Table, titleColumn } from '../../../components/ui';

interface InstallmentPlansListProps {
  plans: InstallmentPlanSummaryItem[];
  onOpenPlan: (planId: string) => void;
  canMutate?: boolean;
  canRecord?: boolean;
  onRecordPayment?: (plan: InstallmentPlanSummaryItem) => void;
  onCancelPlan?: (plan: InstallmentPlanSummaryItem) => void;
}

export const InstallmentPlansList: React.FC<InstallmentPlansListProps> = ({
  plans,
  onOpenPlan,
  canMutate = false,
  canRecord = canMutate,
  onRecordPayment,
  onCancelPlan,
}) => {
  if (plans.length === 0) {
    return (
      <FinancialEmptyState
        title="No payment plans"
        description="This customer has no payment plans."
      />
    );
  }

  return (
    <section aria-labelledby="installment-plans-heading">
      <h2 id="installment-plans-heading" className="mb-4 text-lg font-semibold text-slate-900">
        Payment plans
      </h2>
      <Table
        data={plans}
        keyExtractor={(plan) => plan.id}
        columns={[
          titleColumn<InstallmentPlanSummaryItem>({ header: 'Plan', text: (plan) => plan.description, name: (plan) => (
            <p className="user-text font-medium text-slate-900" dir="auto">{plan.description}</p>
          ), note: (plan) => (
            <>
                  <p className="mt-1 text-xs text-slate-500">
                    Created {formatDateTime(plan.createdAt)}
                  </p>
                  {plan.cancellation && (
                    <p className="user-text mt-1 text-xs text-slate-500" dir="auto">Cancelled: {plan.cancellation.reason || 'No reason recorded'}</p>
                  )}
            </>
          ) }),
          { header: 'Total', align: 'end', accessor: (plan) => (
            <>
              {formatMoney(plan.totalAmount, plan.currency)}
            </>
          ) },
          { header: 'Paid', align: 'end', accessor: (plan) => (
            <>
              {formatMoney(plan.totalPaid, plan.currency)}
            </>
          ) },
          { header: 'Balance due', align: 'end', accessor: (plan) => (
            <>
              <span className="font-semibold text-slate-900">{formatMoney(plan.remainingBalance, plan.currency)}</span>
            </>
          ) },
          { header: 'Start', accessor: (plan) => (
            <>
              {formatBusinessDate(plan.startDate)}
            </>
          ) },
          { header: 'Progress', accessor: (plan) => (
            <>
              {plan.completedInstallmentCount}/{plan.installmentCount} complete
                  {plan.overdueInstallmentCount > 0 && (
                    <span className="block text-xs font-medium text-red-700">
                      {plan.overdueInstallmentCount} overdue
                    </span>
                  )}
            </>
          ) },
          { header: 'Next due', accessor: (plan) => (
            <>
              {formatBusinessDate(plan.nextDueDate)}
            </>
          ) },
          { header: 'Status', accessor: (plan) => (
            <>
              <FinancialStatusBadge type="plan" status={plan.calculatedStatus} />
            </>
          ) },
          { header: 'Action', align: 'end', accessor: (plan) => (
            <>
              <div className="flex flex-wrap justify-end gap-2">
                    {canRecord &&
                      canRecordInstallmentPlanPayment(plan.calculatedStatus) &&
                      onRecordPayment && (
                        <button
                          type="button"
                          onClick={() => onRecordPayment(plan)}
                          className="rounded-md border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                        >
                          Payment
                        </button>
                      )}
                    {canMutate &&
                      canCancelInstallmentPlan(plan.calculatedStatus, plan.totalPaid) &&
                      onCancelPlan && (
                        <button
                          type="button"
                          onClick={() => onCancelPlan(plan)}
                          className="rounded-md border border-amber-200 px-3 py-1.5 text-sm font-medium text-amber-700 hover:bg-amber-50 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                        >
                          Cancel
                        </button>
                      )}
                  <button
                    type="button"
                    onClick={() => onOpenPlan(plan.id)}
                    className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  >
                    View schedule
                  </button>
                  </div>
            </>
          ) },
        ]}
      />
    </section>
  );
};
