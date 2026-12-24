import React, { useState } from 'react';
import { Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Modal } from '../../../components/ui';
import { Table, titleColumn, type Column } from '../../../components/ui';
import { SupplierBills } from './SupplierBills';
import { Link } from 'react-router-dom';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import { Money } from '../../treasury/TreasuryUI';
import { SupplierTransaction } from '../types/supplier.types';
import {
  supplierPaymentMethodLabel,
  supplierTransactionStatusLabels,
  supplierTransactionTypeLabels,
} from '../utils/supplier-labels';
import { BranchRowLabel } from '../../branches/scope/branch-ui';

/** A register narrows the rows to one type, and so the columns that describe them. */
export type SupplierRegister = 'bills' | 'payments' | 'all';

interface Props {
  items: SupplierTransaction[];
  canMutate: boolean;
  showSupplier?: boolean;
  register?: SupplierRegister;
  /** False inside a `TablePanel`. */
  framed?: boolean;
  emptyState?: React.ReactNode;
  onEdit: (transaction: SupplierTransaction) => void;
  onRemove: (transaction: SupplierTransaction) => void;
  onRestore: (transaction: SupplierTransaction) => void;
}

export const SupplierTransactionTable: React.FC<Props> = ({
  items,
  canMutate,
  showSupplier = true,
  register = 'all',
  framed,
  emptyState,
  onEdit,
  onRemove,
  onRestore,
}) => {
  const columns: Column<SupplierTransaction>[] = [
    {
      header: 'Date',
      accessor: (row) => <span className="whitespace-nowrap">{formatBusinessDate(row.transactionDate)}</span>,
    },
    ...(showSupplier
      ? [
          {
            header: 'Supplier',
            accessor: (row: SupplierTransaction) => (
              <div className="min-w-[8rem]">
                <p className="user-text font-semibold text-slate-900" dir="auto">{row.supplier.name}</p>
                <p className="text-xs text-slate-500" dir="ltr">{row.supplier.phone}</p>
                <BranchRowLabel branchId={row.branchId} />
              </div>
            ),
          },
        ]
      : []),
    ...(register === 'all'
      ? [{ header: 'Type', accessor: (row: SupplierTransaction) => englishLabel(supplierTransactionTypeLabels[row.type]) }]
      : []),
    titleColumn({
      header: 'Description',
      wrap: 'min-w-[10rem] max-w-xs',
      text: (row) => row.description,
      name: (row) => <p className="user-text whitespace-pre-line font-medium" dir="auto">{row.description}</p>,
      note: (row) => (
        <>
          {row.reference && (
            <p className="user-text text-xs text-slate-500" dir="auto">Ref: {row.reference}</p>
          )}
          {row.supplierReceiving && <ReceivingLink transaction={row} />}
          <BillsLink transaction={row} />
        </>
      ),
    }),
    ...(register === 'bills'
      ? [
          {
            header: 'Due date',
            accessor: (row: SupplierTransaction) => (
              <span className="whitespace-nowrap">{row.dueDate ? formatBusinessDate(row.dueDate) : '—'}</span>
            ),
          },
        ]
      : []),
    ...(register === 'payments'
      ? [{ header: 'Method', accessor: (row: SupplierTransaction) => supplierPaymentMethodLabel(row.paymentMethod) }]
      : []),
    {
      header: 'Amount',
      align: 'end',
      accessor: (row) =>
        row.currency === 'LBP' ? (
          <Money value={row.amount} currency="LBP" />
        ) : (
          <span className="whitespace-nowrap font-semibold">{formatMoney(row.amount)}</span>
        ),
    },
    {
      header: 'Effect',
      accessor: (row) => (
        <span className={`whitespace-nowrap font-medium ${row.direction === 'INCREASE_OWED' ? 'text-red-700' : 'text-brand-700'}`}>
          {row.direction === 'INCREASE_OWED' ? '+ Owed' : '- Owed'}
        </span>
      ),
    },
    {
      header: 'Status',
      accessor: (row) => (
        <Badge tone={row.status === 'ACTIVE' ? 'success' : 'neutral'}>
          {englishLabel(supplierTransactionStatusLabels[row.status])}
        </Badge>
      ),
    },
  ];

  return (
    <Table
      framed={framed}
      data={items}
      columns={columns}
      keyExtractor={(row) => row.id}
      emptyState={emptyState}
      rowActionsLabel={(row) => `Actions for ${row.description}`}
      rowActions={
        canMutate
          ? (row) =>
              row.status === 'ACTIVE'
                ? [
                    { label: 'Edit', icon: Pencil, onSelect: () => onEdit(row) },
                    { label: 'Remove', icon: Trash2, tone: 'danger' as const, onSelect: () => onRemove(row) },
                  ]
                : [{ label: 'Restore', icon: RotateCcw, onSelect: () => onRestore(row) }]
          : undefined
      }
    />
  );
};

export function englishLabel(label: string): string {
  return label.split(' / ')[0];
}

const ReceivingLink: React.FC<{ transaction: SupplierTransaction }> = ({ transaction }) => {
  const receiving = transaction.supplierReceiving;
  if (!receiving) return null;
  const products = receiving.items.map((item) => `${item.product.name} ×${item.quantity}`).join(', ');
  return <Link title={products} to={`/inventory/receiving/${receiving.id}`} className="mt-1 block max-w-xs truncate text-xs font-semibold text-brand-700 hover:underline">Receiving: {receiving.referenceNumber || receiving.receivedOn} · {products} / عرض مستند الإدخال</Link>;
};

/** Bill photos on a purchase or payment row: direct pages plus its receiving's. */
export function billCount(transaction: SupplierTransaction): number {
  return (transaction._count?.bills ?? 0) + (transaction.supplierReceiving?._count?.receipts ?? 0);
}
const BillsLink: React.FC<{ transaction: SupplierTransaction }> = ({ transaction }) => {
  const [open, setOpen] = useState(false);
  const count = billCount(transaction);
  if (!count) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1 block text-xs font-semibold text-brand-700 hover:underline"
      >
        Bill photos ({count}) / صور الفاتورة
      </button>
      {open && (
        <Modal isOpen size="xl" title="Bill photos" onClose={() => setOpen(false)}>
          <SupplierBills transactionId={transaction.id} />
        </Modal>
      )}
    </>
  );
};
