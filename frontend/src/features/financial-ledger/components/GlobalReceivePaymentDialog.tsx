import React, { useState } from 'react';
import { Button } from '../../../components/ui/Button';
import { Customer } from '../../customers/api/customers.api';
import { RecordDebtPaymentDialog } from '../../customer-financial/components/RecordDebtPaymentDialog';
import { RecordPlanPaymentDialog } from '../../customer-financial/components/RecordPlanPaymentDialog';
import { FinancialErrorState } from '../../customer-financial/components/FinancialErrorState';
import { FinancialStatusBadge } from '../../customer-financial/components/FinancialStatusBadge';
import { useCustomerFinancialSummary } from '../../customer-financial/hooks/useCustomerFinancialSummary';
import {
  DebtSummaryItem,
  InstallmentPlanSummaryItem,
} from '../../customer-financial/types/customer-financial.types';
import {
  canRecordDebtPayment,
  canRecordInstallmentPlanPayment,
} from '../../customer-financial/utils/financial-auth';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../../branches/scope/branch-ui';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';
import { isRecordGone } from '../../../lib/record-gone';
import { AddDepositForm } from '../../deposits/AddDepositForm';
import { CustomerPicker } from '../../customers/components/CustomerPicker';

/** Only these fields are needed to record a payment for a known customer. */
export type ReceivePaymentCustomer = Pick<Customer, 'id' | 'name' | 'phone'>;

interface GlobalReceivePaymentDialogProps {
  onSuccess: () => void;
  /** Skips the customer picker when the caller already knows the customer. */
  initialCustomer?: ReceivePaymentCustomer | null;
}

type SelectedTarget =
  | { type: 'DEBT'; debt: DebtSummaryItem }
  | { type: 'INSTALLMENT_PLAN'; plan: InstallmentPlanSummaryItem }
  | { type: 'DEPOSIT' }
  | null;

export const GlobalReceivePaymentDialog: React.FC<GlobalReceivePaymentDialogProps> = ({
  onSuccess,
  initialCustomer = null,
}) => {
  const [selectedCustomer, setSelectedCustomer] = useState<ReceivePaymentCustomer | null>(
    initialCustomer
  );
  const [selectedTarget, setSelectedTarget] = useState<SelectedTarget>(null);

  // Under All branches the money goes to the customer's own branch.
  useRecordBranch(branchIdOf(selectedCustomer));
  // A caller that passes the customer already names the branch itself.
  const branchLine = initialCustomer ? null : <RecordBranchLine branchId={branchIdOf(selectedCustomer)} />;

  if (!selectedCustomer) {
    return <CustomerPicker selectedCustomer={null} onSelect={setSelectedCustomer} />;
  }

  const step = selectedTarget?.type === 'DEBT' ? (
    <RecordDebtPaymentDialog customerId={selectedCustomer.id} debt={selectedTarget.debt} onSuccess={onSuccess} />
  ) : selectedTarget?.type === 'INSTALLMENT_PLAN' ? (
    <RecordPlanPaymentDialog customerId={selectedCustomer.id} plan={selectedTarget.plan} onSuccess={onSuccess} />
  ) : selectedTarget?.type === 'DEPOSIT' ? (
    <AddDepositForm customer={selectedCustomer} onSuccess={onSuccess} />
  ) : (
    <EligibleObligationPicker
      customer={selectedCustomer}
      onChangeCustomer={() => setSelectedCustomer(null)}
      onSelectDebt={(debt) => setSelectedTarget({ type: 'DEBT', debt })}
      onSelectPlan={(plan) => setSelectedTarget({ type: 'INSTALLMENT_PLAN', plan })}
      onTakeDeposit={() => setSelectedTarget({ type: 'DEPOSIT' })}
    />
  );

  return <>{branchLine}{step}</>;
};

interface EligibleObligationPickerProps {
  customer: ReceivePaymentCustomer;
  onChangeCustomer: () => void;
  onSelectDebt: (debt: DebtSummaryItem) => void;
  onSelectPlan: (plan: InstallmentPlanSummaryItem) => void;
  onTakeDeposit: () => void;
}

const EligibleObligationPicker: React.FC<EligibleObligationPickerProps> = ({
  customer,
  onChangeCustomer,
  onSelectDebt,
  onSelectPlan,
  onTakeDeposit,
}) => {
  const { data, isLoading, isError, error, refetch } = useCustomerFinancialSummary(customer.id, {
    includeCancelled: false,
    includePayments: false,
    debtLimit: 100,
    planLimit: 100,
  });

  if (isLoading) {
    return <p className="py-8 text-center text-sm text-slate-500">Loading eligible obligations...</p>;
  }

  if (!data || (isError && isRecordGone(error))) {
    return (
      <FinancialErrorState
        message="Eligible obligations could not be loaded."
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }

  const debts = data.debts.filter((debt) => canRecordDebtPayment(debt.calculatedStatus));
  const plans = data.installmentPlans.filter((plan) =>
    canRecordInstallmentPlanPayment(plan.calculatedStatus)
  );

  return (
    <div className="space-y-4">
      {isError && <RefreshFailed onRetry={() => void refetch()} />}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Customer</p>
        <p className="user-text mt-1 font-semibold text-slate-900" dir="auto">{customer.name}</p>
        <p className="text-sm text-slate-600">{customer.phone}</p>
        <button type="button" data-reset-choice onClick={onChangeCustomer} className="mt-2 text-sm font-medium text-brand-700">
          Change customer
        </button>
      </div>

      {debts.length === 0 && plans.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">
          No unpaid debts or installment plans are eligible for payment.
        </div>
      ) : (
        <div className="space-y-3">
          {debts.map((debt) => (
            <button
              key={debt.id}
              type="button"
              data-choice onClick={() => onSelectDebt(debt)}
              className="block w-full rounded-lg border border-slate-200 bg-white p-3 text-start hover:bg-brand-50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="user-text font-semibold text-slate-900" dir="auto">{debt.description}</span>
                <FinancialStatusBadge type="debt" status={debt.calculatedStatus} />
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Remaining <bdi dir="ltr">{formatMoney(debt.remainingBalance, debt.currency)}</bdi> · Due {formatBusinessDate(debt.dueDate)}
              </p>
            </button>
          ))}
          {plans.map((plan) => (
            <button
              key={plan.id}
              type="button"
              data-choice onClick={() => onSelectPlan(plan)}
              className="block w-full rounded-lg border border-slate-200 bg-white p-3 text-start hover:bg-brand-50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="user-text font-semibold text-slate-900" dir="auto">{plan.description}</span>
                <FinancialStatusBadge type="plan" status={plan.calculatedStatus} />
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Remaining <bdi dir="ltr">{formatMoney(plan.remainingBalance, plan.currency)}</bdi> · Next due {formatBusinessDate(plan.nextDueDate)}
              </p>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
        <p className="text-sm text-slate-600">Paying before getting the goods? / يدفع قبل استلام البضاعة؟</p>
        <Button variant="secondary" data-choice onClick={onTakeDeposit}>Take a deposit / قبض عربون</Button>
      </div>
    </div>
  );
};
