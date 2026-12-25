import { Ban, ChevronRight, Eye, FileText, Pencil, Wallet } from 'lucide-react';
import { Badge, Table, titleColumn, type Column, type RowMenuItem } from '../../../components/ui';
import { BranchRowLabel } from '../../branches/scope/branch-ui';
import { FinancialStatusBadge } from '../../customer-financial/components/FinancialStatusBadge';
import {
  canCancelDebt,
  canCancelInstallmentPlan,
  canRecordDebtPayment,
  canRecordInstallmentPlanPayment,
} from '../../customer-financial/utils/financial-auth';
import { formatBusinessDate, formatMoney, positiveMoneyOrNull } from '../../customer-financial/utils/financial-format';
import { shopDateTime } from '../../sales-orders/utils/return-labels';
import { useExpandedRows } from '../hooks/useExpandedRows';
import {
  FinancialLedgerDebtItem,
  FinancialLedgerItem,
  FinancialLedgerPaymentItem,
  FinancialLedgerPlanItem,
} from '../types/financial-ledger.types';
import { LedgerCustomerLink } from './LedgerCustomerLink';
import { LedgerPaymentChildPanel } from './LedgerPaymentChildRows';

interface LedgerTableProps {
  items: FinancialLedgerItem[];
  canMutate: boolean;
  onViewDebt: (debt: FinancialLedgerDebtItem) => void;
  onViewPlan: (plan: FinancialLedgerPlanItem) => void;
  onEditDebt: (debt: FinancialLedgerDebtItem) => void;
  onEditPlan: (plan: FinancialLedgerPlanItem) => void;
  onRecordDebtPayment: (debt: FinancialLedgerDebtItem) => void;
  onCancelDebt: (debt: FinancialLedgerDebtItem) => void;
  onRecordPlanPayment: (plan: FinancialLedgerPlanItem) => void;
  onCancelPlan: (plan: FinancialLedgerPlanItem) => void;
  onVoidPayment: (payment: FinancialLedgerPaymentItem) => void;
}

const rowId = (item: FinancialLedgerItem) => `${item.type}-${item.id}`;
const customerName = (item: FinancialLedgerItem) => item.customer?.name ?? 'Walk-in';
/** Left to right, so a minus sign stays in front of its amount in Arabic text. */
const money = (value: string, currency: 'USD' | 'LBP' | undefined) => (
  <bdi dir="ltr" className="whitespace-nowrap">{formatMoney(value, currency)}</bdi>
);

function amounts(item: FinancialLedgerItem) {
  if (item.type === 'PAYMENT') return { amount: item.amount, paid: null, balance: null };
  if (item.type === 'DEBT') return { amount: item.originalAmount, paid: item.totalPaid, balance: item.remainingBalance };
  return {
    amount: item.periodSummary?.totalDue ?? item.totalAmount,
    paid: item.periodSummary?.totalPaid ?? item.totalPaid,
    balance: item.periodSummary?.totalRemaining ?? item.remainingBalance,
  };
}

function description(item: FinancialLedgerItem): string {
  if (item.type !== 'PAYMENT') return item.description;
  if (item.allocations.length === 0) return item.reference || 'Payment';
  return item.allocations
    .map((allocation) => `${allocation.description || 'Unknown target'} ${formatMoney(allocation.amount, allocation.currency)}`)
    .join(', ');
}

function typeLabel(item: FinancialLedgerItem): string {
  if (item.type === 'DEBT') {
    const status = item.displayStatus ?? item.status;
    return `Debt · ${status === 'PAID' ? '1 of 1' : status === 'PARTIALLY_PAID' ? 'Partial' : '0 of 1'}`;
  }
  if (item.type === 'INSTALLMENT_PLAN') {
    return item.periodSummary
      ? `Plan · ${item.periodSummary.installmentCount} this month`
      : `Plan · ${item.completedInstallmentCount} of ${item.installmentCount}`;
  }
  const targets = new Set(item.allocations.map((allocation) => allocation.targetType));
  if (targets.size === 1 && targets.has('INSTALLMENT')) return 'Installment Payment';
  if (targets.size === 1 && targets.has('DEBT')) return 'Debt Payment';
  return item.allocations.length === 0 ? 'Payment' : 'Mixed Payment';
}

export function LedgerTable({
  items, canMutate, onViewDebt, onViewPlan, onEditDebt, onEditPlan, onRecordDebtPayment,
  onCancelDebt, onRecordPlanPayment, onCancelPlan, onVoidPayment,
}: LedgerTableProps) {
  const { isExpanded, toggleRow } = useExpandedRows();

  const columns: Column<FinancialLedgerItem>[] = [
    {
      header: '',
      className: 'w-10 !px-2',
      accessor: (item) => item.type === 'PAYMENT' ? null : (
        <button
          type="button"
          aria-expanded={isExpanded(rowId(item))}
          aria-controls={`ledger-payments-${rowId(item)}`}
          onClick={() => toggleRow(rowId(item))}
          className="inline-flex size-8 items-center justify-center rounded-lg text-slate-500 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50"
        >
          <ChevronRight className={`size-4 ${isExpanded(rowId(item)) ? 'rotate-90' : 'rtl:rotate-180'}`} aria-hidden="true" />
          <span className="sr-only">
            {isExpanded(rowId(item)) ? 'Hide' : 'Show'} payments for {item.customer.name} - {item.description}
          </span>
        </button>
      ),
    },
    {
      header: 'Date',
      accessor: (item) => {
        const date = item.type === 'PAYMENT' ? item.paymentDate : item.type === 'DEBT' ? item.dueDate : item.nextDueDate;
        return (
          <div className={item.type !== 'PAYMENT' && item.status === 'OVERDUE' ? 'font-medium text-red-700' : undefined}>
            <bdi dir="ltr" className="whitespace-nowrap">{formatBusinessDate(date)}</bdi>
            <span className="block text-[11px] font-normal text-slate-500">Created <bdi dir="ltr" className="whitespace-nowrap">{shopDateTime(item.createdAt)}</bdi></span>
          </div>
        );
      },
    },
    titleColumn<FinancialLedgerItem>({
      header: 'Customer / Description',
      text: (item) => [customerName(item), description(item)].sort((a, b) => b.length - a.length)[0],
      name: (item) => (
        <div className="space-y-0.5">
          <p><LedgerCustomerLink customer={item.customer} className="font-semibold" /></p>
          <p className="user-text text-slate-700"><bdi>{description(item)}</bdi></p>
          {item.type === 'DEBT' && positiveMoneyOrNull(item.saleDepositAmount) && (
            <p className="text-[11px] text-slate-500"><bdi dir="ltr">Deposit at sale: {money(item.saleDepositAmount!, item.currency)}</bdi></p>
          )}
          {item.correction.hasCorrections && <Badge tone="info">Corrected</Badge>}
        </div>
      ),
      note: (item) => (
        <div className="space-y-1 text-[11px] text-slate-500">
          <Badge>{typeLabel(item)}</Badge>{' '}
          {item.customer && <bdi dir="ltr" className="whitespace-nowrap">{item.customer.phone}</bdi>}
          <BranchRowLabel branchId={item.branchId} />
        </div>
      ),
    }),
    { header: 'Amount', align: 'end', accessor: (item) => <span className="font-medium">{money(amounts(item).amount, item.currency)}</span> },
    { header: 'Paid', align: 'end', className: 'hidden xl:table-cell', accessor: (item) => amounts(item).paid === null ? '—' : money(amounts(item).paid!, item.currency) },
    { header: 'Balance', align: 'end', accessor: (item) => amounts(item).balance === null ? '—' : <span className="font-semibold">{money(amounts(item).balance!, item.currency)}</span> },
    {
      header: 'Status',
      accessor: (item) => item.type === 'PAYMENT'
        ? <Badge tone={item.status === 'VOIDED' ? 'warning' : 'success'}>{item.status === 'VOIDED' ? 'Voided' : 'Completed'}</Badge>
        // Both fields are optional in practice: a client can outlive the server build that added them.
        : <FinancialStatusBadge type={item.type === 'DEBT' ? 'debt' : 'plan'} status={item.type === 'DEBT' ? item.displayStatus ?? item.status : item.status} />,
    },
  ];

  const actions = (item: FinancialLedgerItem): RowMenuItem[] => {
    if (item.type === 'PAYMENT') {
      return [
        { label: 'View receipt', icon: FileText, to: `/payments/${item.id}/receipt` },
        ...(canMutate && item.customer && !item.sourceSalesOrderId && item.status !== 'VOIDED'
          ? [{ label: 'Void payment', icon: Ban, tone: 'danger' as const, onSelect: () => onVoidPayment(item) }]
          : []),
      ];
    }
    const debt = item.type === 'DEBT';
    const canPay = canMutate && (debt ? canRecordDebtPayment(item.status) : canRecordInstallmentPlanPayment(item.status));
    const canCancel = canMutate && (debt ? canCancelDebt(item.status, item.totalPaid, item.kind) : canCancelInstallmentPlan(item.status, item.totalPaid));
    return [
      { label: 'View details', icon: Eye, onSelect: () => (debt ? onViewDebt(item) : onViewPlan(item)) },
      // The server takes corrections from the admin only.
      ...(canMutate ? [{ label: 'Edit', icon: Pencil, onSelect: () => (debt ? onEditDebt(item) : onEditPlan(item)) }] : []),
      ...(canPay ? [{ label: 'Record payment', icon: Wallet, tone: 'primary' as const, onSelect: () => (debt ? onRecordDebtPayment(item) : onRecordPlanPayment(item)) }] : []),
      ...(canCancel ? [{ label: debt ? 'Cancel debt' : 'Cancel plan', icon: Ban, tone: 'danger' as const, onSelect: () => (debt ? onCancelDebt(item) : onCancelPlan(item)) }] : []),
    ];
  };

  return (
    <Table
      framed={false}
      data={items}
      columns={columns}
      keyExtractor={rowId}
      rowActions={actions}
      rowActionsLabel={(item) => `Actions for ${customerName(item)}`}
      detail={(item) => item.type !== 'PAYMENT' && isExpanded(rowId(item))
        ? <LedgerPaymentChildPanel item={item} regionId={`ledger-payments-${rowId(item)}`} className="border-s-2 border-slate-200 ps-4" />
        : null}
    />
  );
}
