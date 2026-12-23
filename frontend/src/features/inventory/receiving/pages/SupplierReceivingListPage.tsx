import { ClipboardList, Eye, FileSpreadsheet, Plus, Printer } from 'lucide-react';
import React, { useContext, useRef } from 'react';
import toast from 'react-hot-toast';
import { Link, useNavigate } from 'react-router-dom';
import {
  Badge, Button, PageHeader, Pagination, Table, TablePanel, TableToolbar, downloadCsv, fetchAllRows, toCsv,
  useListQuery, usePrintAll, type Column, type ExportColumn,
} from '../../../../components/ui';
import { useAuth } from '../../../../hooks/useAuth';
import { BranchRowLabel, useCreateGuard, useShowBranchColumn } from '../../../branches/scope/branch-ui';
import { BranchScopeContext } from '../../../branches/scope/BranchScopeProvider';
import { formatBusinessDate } from '../../../customer-financial/utils/financial-format';
import { supplierReceivingsApi } from '../api/supplier-receivings.api';
import { useReceivingSupplierOptions, useSupplierReceivings } from '../hooks/useSupplierReceivings';
import type { SupplierReceiving, SupplierReceivingFilters, SupplierReceivingStatus } from '../types/supplier-receiving.types';
import { isReceivingVoided, receivingStatus, receivingStatusLabel } from '../utils/receiving-correction';

const receivedBy = (receiving: SupplierReceiving) => receiving.receivedBy ? `${receiving.receivedBy.fullName} (${receiving.receivedBy.username})` : '—';
const itemCount = (receiving: SupplierReceiving) => receiving._count?.items ?? receiving.items?.length ?? 0;

export const receivingExportColumns = (branchName?: (id: string | undefined) => string): ExportColumn<SupplierReceiving>[] => [
  { header: 'Received on', value: (row) => row.receivedOn },
  { header: 'Reference', value: (row) => row.referenceNumber, text: true },
  { header: 'Supplier', value: (row) => row.supplier?.name ?? 'No supplier' },
  ...(branchName ? [{ header: 'Branch', value: (row: SupplierReceiving) => branchName(row.branchId) }] : []),
  { header: 'Received by', value: (row) => (row.receivedBy ? receivedBy(row) : '') },
  { header: 'Items', value: itemCount },
  { header: 'Status', value: (row) => (isReceivingVoided(row) ? 'Voided' : 'Posted') },
  { header: 'Created', value: (row) => new Date(row.createdAt).toLocaleString('en-GB') },
];

const selectClass = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal';

export const SupplierReceivingListPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const scope = useContext(BranchScopeContext);
  const branch = scope?.selection;
  const list = useListQuery({
    listKey: 'supplier-receivings',
    userId: user?.id,
    scope: { branch: branch?.kind === 'branch' ? branch.branchId : branch?.kind },
    // A supplier belongs to one branch: the choice does not follow the user to another.
    scopedFilters: ['supplierId'],
  });
  const { page, pageSize, search } = list.query;
  const saved = list.query.filters;
  const status = saved.status === 'POSTED' || saved.status === 'VOIDED' ? (saved.status as SupplierReceivingStatus) : undefined;
  // The rows, the export and the print all come from this one query.
  const filters: SupplierReceivingFilters = {
    page,
    pageSize,
    supplierId: saved.supplierId || undefined,
    status,
    referenceNumber: search.trim() || undefined,
  };
  const query = useSupplierReceivings(filters);
  list.clampPage(query.data?.pagination.totalPages);
  const suppliers = useReceivingSupplierOptions();
  const createGuard = useCreateGuard();
  const showBranch = useShowBranchColumn();

  const branchName = (id: string | undefined) => scope?.branches.find((item) => item.id === id)?.name ?? '';
  // Two branches can each have a supplier of the same name.
  const supplierLabel = (supplier: { name: string; branchId?: string }) => {
    const where = showBranch ? branchName(supplier.branchId) : '';
    return where ? `${supplier.name} — ${where}` : supplier.name;
  };

  const allRows = () => fetchAllRows(async (next, size) => {
    const result = await supplierReceivingsApi.list({ ...filters, page: next, pageSize: size });
    return { items: result.items, totalPages: result.pagination.totalPages };
  });
  const printing = usePrintAll(allRows, () => toast.error('Print failed. Try again.'));
  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      const columns = receivingExportColumns(showBranch ? branchName : undefined);
      downloadCsv(`receivings-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(columns, await allRows()));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };

  const rows = printing.rows ?? query.data?.items ?? [];
  const filtered = Boolean(filters.supplierId || filters.status || filters.referenceNumber);
  const setFilter = (name: string, value: string) => list.update({ filters: { ...saved, [name]: value } });

  const columns: Column<SupplierReceiving>[] = [
    { header: 'Reference / المرجع', accessor: (row) => <Link aria-label={`View receiving ${row.id}`} to={`/inventory/receiving/${row.id}`} className="font-semibold text-brand-700 hover:underline"><bdi>{row.referenceNumber || '—'}</bdi></Link> },
    { header: 'Supplier / المورد', accessor: (row) => <span className="font-semibold text-slate-900"><span className="user-text" dir="auto">{row.supplier?.name ?? 'No supplier / بدون مورّد'}</span><BranchRowLabel branchId={row.branchId} /></span> },
    { header: 'Date / التاريخ', accessor: (row) => <span className="whitespace-nowrap">{formatBusinessDate(row.receivedOn)}</span> },
    { header: 'Items / الأصناف', accessor: itemCount, align: 'end' },
    { header: 'Received by / المستلم', accessor: receivedBy },
    { header: 'Status / الحالة', accessor: (row) => <Badge tone={isReceivingVoided(row) ? 'danger' : 'success'}>{receivingStatusLabel[receivingStatus(row)]}</Badge> },
    { header: 'Created / الإنشاء', accessor: (row) => <span className="text-xs text-slate-500">{new Date(row.createdAt).toLocaleString('en-GB')}</span> },
  ];

  return <div className="space-y-5">
    <PageHeader
      title="Stock Receiving / إدخال المخزون"
      icon={<ClipboardList />}
      description="Posted inventory receiving documents — admins can correct or void them / مستندات إدخال مخزون مُرحّلة — يمكن للمدير تصحيحها أو إلغاؤها"
      actions={<>
        <Button variant="secondary" icon={<Printer />} onClick={() => { void printing.print(); }}>Print</Button>
        {createGuard.blocked && <Button icon={<Plus />} disabled title={createGuard.reason}>New Receiving / إدخال مخزون جديد</Button>}
      </>}
      exports={query.data?.items.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined}
      addNew={createGuard.blocked ? undefined : { label: 'New Receiving / إدخال مخزون جديد', to: '/inventory/receiving/new' }}
    />
    <TablePanel
      toolbar={<TableToolbar
        search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search reference / بحث بالمرجع', placeholder: 'Reference / المرجع', busy: query.isFetching }}
        filter={{
          active: [filters.supplierId, filters.status].filter(Boolean).length,
          content: <div className="space-y-3 p-1">
            <label className="block text-xs font-semibold text-slate-600">
              Supplier / المورد
              <select value={saved.supplierId ?? ''} onChange={(event) => setFilter('supplierId', event.target.value)} className={selectClass}>
                <option value="">All / الكل</option>
                {suppliers.data?.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplierLabel(supplier)}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-600">
              Status / الحالة
              <select value={status ?? ''} onChange={(event) => setFilter('status', event.target.value)} className={selectClass}>
                <option value="">All / الكل</option>
                <option value="POSTED">{receivingStatusLabel.POSTED}</option>
                <option value="VOIDED">{receivingStatusLabel.VOIDED}</option>
              </select>
            </label>
          </div>,
        }}
        onRefresh={() => { void query.refetch(); }}
      />}
      footer={query.data?.items.length ? <Pagination currentPage={page} totalPages={query.data.pagination.totalPages || 1} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
    >
      {query.isLoading ? <p role="status" className="p-8 text-center text-slate-500">Loading receivings… / جارٍ تحميل مستندات الإدخال…</p>
        : query.isError ? <div role="alert" className="space-y-2 p-8 text-center text-red-700">
          <p>Unable to load receiving documents / تعذر تحميل مستندات الإدخال</p>
          <Button variant="secondary" onClick={() => { void query.refetch(); }}>Retry / إعادة المحاولة</Button>
        </div>
        : <Table
          framed={false}
          data={rows}
          columns={columns}
          keyExtractor={(row) => row.id}
          rowActions={(row) => [{ label: 'View / عرض', icon: Eye, onSelect: () => navigate(`/inventory/receiving/${row.id}`) }]}
          rowActionsLabel={(row) => `Actions for receiving ${row.referenceNumber || row.id}`}
          emptyState={filtered
            ? <p className="p-8 text-center text-sm text-slate-500">No receiving documents match these filters / لا توجد مستندات مطابقة</p>
            : <div className="p-10 text-center">
              <ClipboardList className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-3 font-semibold">No receiving documents / لا توجد مستندات إدخال</p>
              {!createGuard.blocked && <Link to="/inventory/receiving/new" className="mt-3 inline-block font-semibold text-brand-700">Create the first receiving / أنشئ أول مستند إدخال</Link>}
            </div>}
        />}
    </TablePanel>
  </div>;
};
