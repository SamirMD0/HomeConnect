import React, { useContext, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { FileSpreadsheet, Plus, Printer, Truck } from 'lucide-react';
import {
  Button, PageHeader, Pagination, TablePanel, TableToolbar, downloadCsv, fetchAllRows, toCsv,
  useListQuery, usePrintAll, type ExportColumn,
} from '../../components/ui';
import { SupplierActionDialog } from '../../features/suppliers/components/SupplierActionDialog';
import { SupplierFormDialog } from '../../features/suppliers/components/SupplierFormDialog';
import { SupplierTable } from '../../features/suppliers/components/SupplierTable';
import { suppliersApi } from '../../features/suppliers/api/suppliers.api';
import { useSupplierMutations } from '../../features/suppliers/hooks/useSupplierMutations';
import { useSuppliers } from '../../features/suppliers/hooks/useSuppliers';
import { Supplier, SupplierFilters } from '../../features/suppliers/types/supplier.types';
import { useAuth } from '../../hooks/useAuth';
import { BranchScopeContext } from '../../features/branches/scope/BranchScopeProvider';
import { branchIdOf, useCreateGuard, useRecordBranch } from '../../features/branches/scope/branch-ui';

type SupplierAction = { kind: 'archive'|'restore'; supplier: Supplier } | null;

const sortOptions = [
  { value: 'name:asc', label: 'Name A-Z / الاسم' },
  { value: 'createdAt:desc', label: 'Newest / الأحدث' },
  { value: 'balance:desc', label: 'Highest balance / أعلى رصيد' },
];

export const supplierExportColumns: ExportColumn<Supplier>[] = [
  { header: 'Supplier', value: (row) => row.name },
  { header: 'Company', value: (row) => row.companyName },
  { header: 'Phone', value: (row) => row.phone, text: true },
  { header: 'Balance (USD book)', value: (row) => row.balance },
  { header: 'Balance USD', value: (row) => row.balanceByCurrency?.USD },
  { header: 'Balance LBP', value: (row) => row.balanceByCurrency?.LBP },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Archived') },
];

export const SuppliersPage: React.FC = () => {
  const { user } = useAuth();
  const canMutate = user?.role === 'ADMIN';
  const branch = useContext(BranchScopeContext)?.selection;
  const list = useListQuery({
    listKey: 'suppliers',
    userId: user?.id,
    scope: { branch: branch?.kind === 'branch' ? branch.branchId : branch?.kind },
    defaults: { sort: 'name', direction: 'asc' },
  });
  const { page, pageSize, search, sort, direction } = list.query;
  const status = list.query.filters.isActive;
  // The rows, the export and the print all come from this one query.
  const filters: SupplierFilters = {
    search: search || undefined,
    isActive: status === 'true' ? true : status === 'false' ? false : undefined,
    sortBy: sort as SupplierFilters['sortBy'],
    sortOrder: direction,
    page,
    pageSize,
  };
  const suppliers = useSuppliers(filters);
  list.clampPage(suppliers.data?.pagination.totalPages);
  const mutations = useSupplierMutations();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [action, setAction] = useState<SupplierAction>(null);
  useRecordBranch(branchIdOf(editing ?? action?.supplier));
  const createGuard = useCreateGuard();

  const allRows = () => fetchAllRows(async (next, size) => {
    const result = await suppliersApi.list({ ...filters, page: next, pageSize: size });
    return { items: result.items, totalPages: result.pagination.totalPages };
  });
  const printing = usePrintAll(allRows, () => toast.error('Print failed. Try again.'));
  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      downloadCsv(`suppliers-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(supplierExportColumns, await allRows()));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };

  const rows = printing.rows ?? suppliers.data?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Suppliers / المورّدين"
        icon={<Truck />}
        description="Manage supplier contacts and balances / إدارة بيانات وأرصدة المورّدين"
        actions={
          <>
            <Button variant="secondary" icon={<Printer />} onClick={() => { void printing.print(); }}>Print</Button>
            {canMutate && createGuard.blocked && <Button icon={<Plus />} disabled title={createGuard.reason}>Add Supplier / إضافة مورّد</Button>}
          </>
        }
        exports={suppliers.data?.items.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined}
        addNew={canMutate && !createGuard.blocked ? { label: 'Add Supplier / إضافة مورّد', onClick: () => { setEditing(null); setFormOpen(true); } } : undefined}
      />
      <TablePanel
        toolbar={
          <TableToolbar
            search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search / بحث', placeholder: 'Name, phone, company / الاسم، الهاتف، الشركة', busy: suppliers.isFetching }}
            filter={{
              active: status ? 1 : 0,
              content: (
                <label className="block p-1 text-xs font-semibold text-slate-600">
                  Status / الحالة
                  <select value={status ?? ''} onChange={(event) => list.update({ filters: event.target.value ? { isActive: event.target.value } : {} })} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                    <option value="">All / الكل</option>
                    <option value="true">Active / نشط</option>
                    <option value="false">Archived / مؤرشف</option>
                  </select>
                </label>
              ),
            }}
            sort={{
              value: `${sort}:${direction}`,
              options: sortOptions,
              onChange: (value) => { const [by, order] = value.split(':'); list.update({ sort: by, direction: order as 'asc' | 'desc' }); },
            }}
            onRefresh={() => { void suppliers.refetch(); }}
          />
        }
        footer={suppliers.data?.items.length ? <Pagination currentPage={page} totalPages={suppliers.data.pagination.totalPages || 1} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
      >
        {suppliers.isLoading ? (
          <p role="status" className="p-8 text-center text-slate-500">Loading suppliers... / جارٍ تحميل المورّدين</p>
        ) : suppliers.isError ? (
          <div role="alert" className="space-y-2 p-8 text-center text-red-700">
            <p>Unable to load suppliers / تعذر تحميل المورّدين</p>
            <Button variant="secondary" onClick={() => { void suppliers.refetch(); }}>Retry / إعادة المحاولة</Button>
          </div>
        ) : (
          <SupplierTable
            framed={false}
            items={rows}
            canMutate={canMutate}
            emptyState={<p className="p-8 text-center text-sm text-slate-500">{search || status ? 'No suppliers match these filters / لا يوجد مورّدون مطابقون' : 'No suppliers yet / لا يوجد مورّدون'}</p>}
            onEdit={(supplier) => { setEditing(supplier); setFormOpen(true); }}
            onArchive={(supplier) => setAction({ kind: 'archive', supplier })}
            onRestore={(supplier) => setAction({ kind: 'restore', supplier })}
          />
        )}
      </TablePanel>
      <SupplierFormDialog open={formOpen} supplier={editing} onClose={() => { setFormOpen(false); setEditing(null); }} />
      <SupplierActionDialog open={Boolean(action)} title={action?.kind === 'archive' ? 'Archive Supplier / أرشفة المورّد' : 'Restore Supplier / استعادة المورّد'} confirmLabel={action?.kind === 'archive' ? 'Archive / أرشفة' : 'Restore / استعادة'} onClose={() => setAction(null)} onConfirm={(input) => action?.kind === 'archive' ? mutations.archive.mutateAsync({ id: action.supplier.id, input }) : mutations.restore.mutateAsync({ id: action!.supplier.id, input })} />
    </div>
  );
};
