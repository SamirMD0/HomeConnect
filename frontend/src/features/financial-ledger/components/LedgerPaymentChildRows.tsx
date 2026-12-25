import React from 'react';
import {
  PaymentAllocationSummary,
  RecentFinancialPayment,
} from '../../customer-financial/types/customer-financial.types';
import { formatBusinessDate, formatDateTime, formatMoney } from '../../customer-financial/utils/financial-format';
import { allocationTargetLabels, paymentMethodLabels } from '../../customer-financial/utils/financial-labels';
import {
  FinancialLedgerDebtItem,
  FinancialLedgerPlanItem,
} from '../types/financial-ledger.types';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';
import { isRecordGone } from '../../../lib/record-gone';
import { useLedgerRowPayments } from '../hooks/useLedgerRowPayments';

export const LedgerPaymentChildPanel: React.FC<{
  item: FinancialLedgerDebtItem | FinancialLedgerPlanItem;
  regionId: string;
  className?: string;
}> = ({ item, regionId, className = '' }) => {
  const { payments, isLoading, isError, error, hasData, refetch } = useLedgerRowPayments(item, true);
  const lost = isError && (!hasData || isRecordGone(error));

  return (
    <div
      id={regionId}
      role="region"
      aria-label={`Payments for ${item.customer.name} - ${item.description}`}
      aria-busy={isLoading}
      className={className}
    >
      {isLoading ? (
        <PaymentChildLoadingState />
      ) : lost ? (
        <PaymentChildErrorState onRetry={refetch} />
      ) : (
        <>
          {isError && <RefreshFailed onRetry={refetch} />}
          <PaymentChildContent item={item} payments={payments} />
        </>
      )}
    </div>
  );
};

const PaymentChildContent: React.FC<{
  item: FinancialLedgerDebtItem | FinancialLedgerPlanItem;
  payments: RecentFinancialPayment[];
}> = ({ item, payments }) => {
  const paymentViews = payments.map((payment) => buildPaymentChildView(item, payment));

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        Payments ({paymentViews.length})
      </p>
      {paymentViews.length === 0 ? (
        <div className="flex min-h-12 items-center text-xs text-slate-500">No payments recorded yet.</div>
      ) : (
        <div className="divide-y divide-slate-200/70 rounded-md border border-slate-200 bg-white">
          {paymentViews.map((paymentView) => (
            <PaymentChildCard key={paymentView.payment.id} item={item} paymentView={paymentView} />
          ))}
        </div>
      )}
    </div>
  );
};

const PaymentChildCard: React.FC<{ item: FinancialLedgerDebtItem | FinancialLedgerPlanItem; paymentView: LedgerPaymentChildView }> = ({ item, paymentView }) => {
  const { payment, parentAmount, showTotalAmount, parentAllocations, showAllocationBreakdown } = paymentView;
  const isVoided = Boolean(payment.voidedAt);

  return (
    <div className="px-3 py-2 text-xs">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-start">
        <div className="min-w-0 text-slate-600">
          <p>
            <span className="font-medium text-slate-900">{formatBusinessDate(payment.paymentDate)}</span>
            <span className="mx-2 text-slate-300">·</span>
            <span>{paymentMethodLabels[payment.paymentMethod]}</span>
            {isVoided && (
              <span className="ml-2 inline-flex rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700 ring-1 ring-amber-600/20">
                Voided
              </span>
            )}
          </p>
          <p className="user-text mt-1 text-slate-500" dir="auto">
            {payment.reference ? `Ref: ${payment.reference} · ` : ''}
            Recorded by {payment.createdBy.name} on {formatDateTime(payment.createdAt)}
          </p>
          {payment.notes && <p className="user-text mt-1 line-clamp-2 text-slate-500" dir="auto">{payment.notes}</p>}
          {payment.voidReason && <p className="user-text mt-1 text-amber-700" dir="auto">Void reason: {payment.voidReason}</p>}
          {showAllocationBreakdown && (
            <ul className="mt-2 space-y-1 border-s border-slate-200 ps-3">
              {parentAllocations.map((allocation) => (
                <li key={allocation.id} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-slate-500">
                    <span className="font-medium text-slate-700">{allocationLabel(allocation)}</span>
                    {allocation.description && <span className="user-text" dir="auto"> · {allocation.description}</span>}
                  </span>
                  <span className="font-semibold tabular-nums text-slate-900">{formatMoney(allocation.amount, item.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p
          className={`text-end font-semibold tabular-nums ${
            isVoided ? 'text-slate-400 line-through' : 'text-slate-900'
          }`}
        >
          <bdi dir="ltr">{formatMoney(parentAmount, parentAllocations.length ? item.currency : payment.currency)}</bdi>
          {showTotalAmount && (
            <span className="block text-xs font-normal text-slate-500">
              of <bdi dir="ltr">{formatMoney(payment.totalAmount, payment.currency)}</bdi> total
            </span>
          )}
        </p>
      </div>
    </div>
  );
};

const PaymentChildLoadingState: React.FC = () => (
  <div className="space-y-2" aria-label="Loading payments">
    <div className="h-3 w-24 animate-pulse rounded bg-slate-200" />
    <div className="h-10 animate-pulse rounded bg-slate-200" />
    <div className="h-10 w-2/3 animate-pulse rounded bg-slate-200" />
  </div>
);

const PaymentChildErrorState: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
    <span>Payments could not be loaded.</span>
    <button type="button" onClick={onRetry} className="ml-3 font-semibold underline">
      Retry
    </button>
  </div>
);

interface LedgerPaymentChildView {
  payment: RecentFinancialPayment;
  parentAmount: string;
  parentAllocations: PaymentAllocationSummary[];
  showTotalAmount: boolean;
  showAllocationBreakdown: boolean;
}

export function buildPaymentChildView(
  item: FinancialLedgerDebtItem | FinancialLedgerPlanItem,
  payment: RecentFinancialPayment
): LedgerPaymentChildView {
  const parentAllocations = payment.allocations.filter((allocation) => isAllocationForParent(item, allocation));
  const parentAmount =
    parentAllocations.length > 0
      ? sumMoneyStrings(parentAllocations.map((allocation) => allocation.amount))
      : payment.totalAmount;

  return {
    payment,
    parentAmount,
    parentAllocations,
    // Pounds paid off a dollar debt, or the other way, are two figures: always show both.
    showTotalAmount:
      (parentAllocations.length > 0 && (item.currency ?? 'USD') !== (payment.currency ?? 'USD')) ||
      compareMoneyStrings(parentAmount, payment.totalAmount) !== 0,
    showAllocationBreakdown:
      parentAllocations.length > 1 ||
      parentAllocations.some((allocation) => allocation.targetType === 'INSTALLMENT'),
  };
}

function isAllocationForParent(
  item: FinancialLedgerDebtItem | FinancialLedgerPlanItem,
  allocation: PaymentAllocationSummary
): boolean {
  if (item.type === 'DEBT') return allocation.debtId === item.id;
  return allocation.planId === item.id;
}

function allocationLabel(allocation: PaymentAllocationSummary): string {
  if (allocation.targetType === 'INSTALLMENT') return 'Installment';
  return allocationTargetLabels[allocation.targetType];
}

function sumMoneyStrings(values: string[]): string {
  const cents = values.reduce((total, value) => total + moneyStringToCents(value), 0n);
  return centsToMoneyString(cents);
}

function compareMoneyStrings(left: string, right: string): number {
  const leftCents = moneyStringToCents(left);
  const rightCents = moneyStringToCents(right);
  if (leftCents === rightCents) return 0;
  return leftCents > rightCents ? 1 : -1;
}

function moneyStringToCents(value: string): bigint {
  const trimmed = value.trim();
  const isNegative = trimmed.startsWith('-');
  const unsigned = isNegative ? trimmed.slice(1) : trimmed;
  const [whole = '0', rawFraction = ''] = unsigned.split('.');
  const fraction = rawFraction.padEnd(2, '0').slice(0, 2);
  const cents = BigInt(whole || '0') * 100n + BigInt(fraction || '0');
  return isNegative ? -cents : cents;
}

function centsToMoneyString(cents: bigint): string {
  const isNegative = cents < 0n;
  const absolute = isNegative ? -cents : cents;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  return `${isNegative ? '-' : ''}${whole.toString()}.${fraction}`;
}
