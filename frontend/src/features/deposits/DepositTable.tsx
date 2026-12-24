import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, FileClock, FileInput, FileOutput, PackageCheck, Undo2 } from 'lucide-react';
import { Badge, RowMenu, Table, titleColumn, type BadgeTone, type Column, type RowMenuItem } from '../../components/ui';
import { BranchRowLabel } from '../branches/scope/branch-ui';
import { formatBusinessDate, formatMoney } from '../customer-financial/utils/financial-format';
import { depositInvoiceText, type DepositRow, type DepositStatus } from './deposits.types';

export type DepositAction = 'view' | 'use' | 'remove' | 'cancel' | 'deliver' | 'convert';
type OnAction = (action: DepositAction, row: DepositRow) => void;

const statuses: Record<DepositStatus, { label: string; tone: BadgeTone }> = {
  HELD: { label: 'Held / محتفظ به', tone: 'info' },
  PARTLY_USED: { label: 'Partly used / مستعمل جزئيًا', tone: 'info' },
  USED: { label: 'Used / مستعمل', tone: 'success' },
  REFUNDED: { label: 'Refunded / مردود', tone: 'neutral' },
  VOIDED: { label: 'Reversed / ملغى', tone: 'neutral' },
  REFUND_NOT_RECORDED: { label: 'Cancelled, refund not recorded / ملغى دون تسجيل الرد', tone: 'warning' },
};

export const DepositStatusBadge = ({ status }: { status: DepositStatus }) =>
  <Badge tone={statuses[status].tone} className="whitespace-normal">{statuses[status].label}</Badge>;

/** The row's actions. The server decides what is allowed; nothing is worked out from the role here. */
export function depositMenu(row: DepositRow, onAction: OnAction): RowMenuItem[] {
  const item = (action: DepositAction, label: string, more: Partial<RowMenuItem>): RowMenuItem => ({ label, onSelect: () => onAction(action, row), ...more });
  return [
    item('view', 'View / عرض', { icon: Eye }),
    ...(row.can.useOnInvoice ? [item('use', 'Use on invoice / استعمال على فاتورة', { icon: FileInput, tone: 'primary' })] : []),
    ...(row.can.deliver ? [item('deliver', 'Mark delivered / تم التسليم', { icon: PackageCheck })] : []),
    ...(row.can.convert ? [item('convert', 'Convert / تحويل', { icon: FileClock })] : []),
    ...(row.can.removeFromInvoice ? [item('remove', 'Remove from invoice / إزالة من الفاتورة', { icon: FileOutput })] : []),
    ...(row.can.cancel ? [item('cancel', row.status === 'REFUND_NOT_RECORDED' ? 'Record the refund / تسجيل الرد' : 'Cancel and refund / إلغاء ورد المبلغ', { icon: Undo2, tone: 'danger' })] : []),
  ];
}

const amountText = (row: DepositRow) => formatMoney(row.amount, row.currency)
  + (row.status === 'PARTLY_USED' ? ` · ${formatMoney(row.left, row.currency)} left` : '');

function InvoiceName({ row }: { row: DepositRow }) {
  const text = <span className={row.invoice ? 'user-text' : 'text-slate-500'} dir="auto">{depositInvoiceText(row)}</span>;
  return row.invoice?.orderId
    ? <Link to={`/sales-orders/${row.invoice.orderId}`} className="font-medium text-brand-700 hover:underline">{text}</Link> : text;
}

const menuName = (row: DepositRow) => `Actions for the deposit of ${row.customer.name}`;

export function DepositTable({ rows, showCustomer = true, onAction }: { rows: DepositRow[]; showCustomer?: boolean; onAction: OnAction }) {
  const [menu, setMenu] = useState<string | null>(null);
  const columns: Column<DepositRow>[] = [
    ...(showCustomer ? [titleColumn<DepositRow>({
      header: 'Customer', wrap: 'min-w-40', text: (row) => row.customer.name,
      name: (row) => <p className="user-text font-semibold text-slate-900" dir="auto">{row.customer.name}</p>,
      note: (row) => <><p className="text-xs text-slate-500"><bdi dir="ltr">{row.customer.phone}</bdi></p><BranchRowLabel branchId={row.branchId} /></>,
    })] : []),
    { header: 'Invoice', accessor: (row) => <div className="min-w-56"><InvoiceName row={row} /></div> },
    { header: 'Deposit', align: 'end', className: 'whitespace-nowrap font-semibold text-slate-900', accessor: amountText },
    { header: 'Date', className: 'whitespace-nowrap', accessor: (row) => formatBusinessDate(row.date) },
    { header: 'Status', accessor: (row) => <DepositStatusBadge status={row.status} /> },
  ];
  return <>
    <div className="hidden md:block">
      <Table framed={false} data={rows} columns={columns} keyExtractor={(row) => row.id} rowActionsLabel={menuName} rowActions={(row) => depositMenu(row, onAction)} />
    </div>
    <div className="divide-y divide-slate-200 md:hidden">
      {rows.map((row) => (
        <article key={row.id} className="flex items-start gap-3 py-3">
          <div className="min-w-0 flex-1 space-y-1 text-sm">
            {showCustomer && <p className="user-text font-semibold text-slate-900" dir="auto">{row.customer.name}</p>}
            {showCustomer && <BranchRowLabel branchId={row.branchId} />}
            <p><InvoiceName row={row} /></p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold tabular-nums text-slate-900">{amountText(row)}</span>
              <span className="text-slate-500">{formatBusinessDate(row.date)}</span>
              <DepositStatusBadge status={row.status} />
            </p>
          </div>
          <RowMenu label={menuName(row)} items={depositMenu(row, onAction)} open={menu === row.id} onOpenChange={(open) => setMenu(open ? row.id : null)} />
        </article>
      ))}
    </div>
  </>;
}
