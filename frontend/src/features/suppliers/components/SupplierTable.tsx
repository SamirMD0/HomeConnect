import React from 'react';
import { Archive, ArchiveRestore, Eye, Pencil } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Table, titleColumn, type Column } from '../../../components/ui';
import { NativeBalances } from '../../treasury/NativeBalances';
import { Supplier } from '../types/supplier.types';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { SupplierStatusBadge } from './SupplierStatusBadge';
import { BRANCH_COLUMN_LABEL, BranchBadge, useShowBranchColumn } from '../../branches/scope/branch-ui';

export const SupplierTable: React.FC<{
  items: Supplier[];
  canMutate: boolean;
  onEdit: (s: Supplier) => void;
  onArchive: (s: Supplier) => void;
  onRestore: (s: Supplier) => void;
  /** False inside a `TablePanel`. */
  framed?: boolean;
  emptyState?: React.ReactNode;
}> = ({ items, canMutate, onEdit, onArchive, onRestore, framed, emptyState }) => {
  const showBranch = useShowBranchColumn();
  const navigate = useNavigate();
  const open = (s: Supplier) => navigate(`/suppliers/${s.id}`);
  const columns: Column<Supplier>[] = [
    titleColumn({
      header: 'Supplier / المورّد',
      text: (s) => s.name,
      name: (s) => (
        <Link
          to={`/suppliers/${s.id}`}
          onClick={(event) => event.stopPropagation()}
          className="user-text font-semibold text-brand-700 hover:underline"
          dir="auto"
        >
          {s.name}
        </Link>
      ),
    }),
    ...(showBranch
      ? [{ header: BRANCH_COLUMN_LABEL, accessor: (s: Supplier) => <BranchBadge branchId={s.branchId} /> }]
      : []),
    {
      header: 'Company / الشركة',
      accessor: (s) => <span className="user-text" dir="auto">{s.companyName || '—'}</span>,
    },
    { header: 'Phone / الهاتف', accessor: (s) => <bdi dir="ltr" className="whitespace-nowrap">{s.phone}</bdi> },
    {
      header: 'Balance / الرصيد',
      align: 'end',
      accessor: (s) => (
        <>
          <span className="whitespace-nowrap font-semibold">{formatMoney(s.balance)}</span>
          <div>
            <NativeBalances value={s.balanceByCurrency} />
          </div>
        </>
      ),
    },
    { header: 'Status / الحالة', accessor: (s) => <SupplierStatusBadge active={s.isActive} /> },
  ];

  return (
    <Table
      framed={framed}
      data={items}
      columns={columns}
      keyExtractor={(s) => s.id}
      onRowClick={open}
      emptyState={emptyState}
      rowActionsLabel={(s) => `Actions for ${s.name}`}
      rowActions={(s) => [
        { label: 'View', icon: Eye, onSelect: () => open(s) },
        ...(canMutate
          ? [
              { label: 'Edit', icon: Pencil, onSelect: () => onEdit(s) },
              s.isActive
                ? { label: 'Archive', icon: Archive, onSelect: () => onArchive(s) }
                : { label: 'Restore', icon: ArchiveRestore, onSelect: () => onRestore(s) },
            ]
          : []),
      ]}
    />
  );
};
