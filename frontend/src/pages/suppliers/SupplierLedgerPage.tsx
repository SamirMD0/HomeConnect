import React, { useContext, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { FileSpreadsheet, Plus, Printer } from 'lucide-react';
import {
  Button, PageHeader, Pagination, TablePanel, TableToolbar, Tabs, downloadCsv, fetchAllRows, toCsv,
  useListQuery, usePrintAll, type ExportColumn,
} from '../../components/ui';
import { SupplierActionDialog } from '../../features/suppliers/components/SupplierActionDialog';
import { SupplierLedgerFilters } from '../../features/suppliers/components/SupplierLedgerFilters';
import { SupplierSummaryCards } from '../../features/suppliers/components/SupplierSummaryCards';
import { SupplierTransactionFormDialog, type SupplierTransactionPrefill } from '../../features/suppliers/components/SupplierTransactionFormDialog';
import { SupplierTransactionTable, englishLabel, type SupplierRegister } from '../../features/suppliers/components/SupplierTransactionTable';
import { supplierLedgerApi } from '../../features/suppliers/api/supplier-ledger.api';
import { useSupplierLedger } from '../../features/suppliers/hooks/useSupplierLedger';
import { useSupplierTransactionMutations } from '../../features/suppliers/hooks/useSupplierMutations';
import { useSuppliers } from '../../features/suppliers/hooks/useSuppliers';
import { ProtectedActionInput, SupplierLedgerFilters as FilterValues, SupplierTransaction, SupplierTransactionType } from '../../features/suppliers/types/supplier.types';
import { supplierPaymentMethodLabel, supplierTransactionStatusLabels, supplierTransactionTypeLabels } from '../../features/suppliers/utils/supplier-labels';
import { useAuth } from '../../hooks/useAuth';
import { BranchScopeContext } from '../../features/branches/scope/BranchScopeProvider';
import { branchIdOf, useRecordBranch } from '../../features/branches/scope/branch-ui';

type Action = { kind: 'remove'|'restore'; transaction: SupplierTransaction } | null;

const registerTypes: Record<SupplierRegister, SupplierTransactionType | undefined> = {
  bills: 'SUPPLIER_DEBT',
  payments: 'SUPPLIER_PAYMENT',
  all: undefined,
};
/** One object for the life of the page: the form resets whenever its prefill changes. */
const paymentPrefill: SupplierTransactionPrefill = { type: 'SUPPLIER_PAYMENT' };
const sortOptions = [
  { value: 'transactionDate:desc', label: 'Newest first / الأحدث' },
  { value: 'transactionDate:asc', label: 'Oldest first / الأقدم' },
  { value: 'amount:desc', label: 'Largest amount / الأعلى' },
  { value: 'amount:asc', label: 'Smallest amount / الأدنى' },
  { value: 'supplier:asc', label: 'Supplier A-Z / المورّد' },
];

export const supplierLedgerExportColumns: ExportColumn<SupplierTransaction>[] = [
  { header: 'Date', value: (row) => row.transactionDate },
  { header: 'Supplier', value: (row) => row.supplier.name },
  { header: 'Phone', value: (row) => row.supplier.phone, text: true },
  { header: 'Type', value: (row) => englishLabel(supplierTransactionTypeLabels[row.type]) },
  { header: 'Description', value: (row) => row.description },
  { header: 'Reference', value: (row) => row.reference, text: true },
  { header: 'Due date', value: (row) => row.dueDate },
  { header: 'Payment method', value: (row) => (row.paymentMethod ? supplierPaymentMethodLabel(row.paymentMethod) : '') },
  { header: 'Currency', value: (row) => row.currency ?? 'USD' },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Effect', value: (row) => (row.direction === 'INCREASE_OWED' ? 'Increases owed' : 'Reduces owed') },
  { header: 'Status', value: (row) => englishLabel(supplierTransactionStatusLabels[row.status]) },
];

export const SupplierLedgerPage: React.FC = () => {
  const { user } = useAuth();
  const canMutate = user?.role === 'ADMIN';
  const branch = useContext(BranchScopeContext)?.selection;
  const branchKey = branch?.kind === 'branch' ? branch.branchId : branch?.kind;
  const list = useListQuery({
    listKey: 'supplier-ledger',
    userId: user?.id,
    scope: { branch: branchKey },
    scopedFilters: ['supplierId'],
    defaults: { sort: 'transactionDate', direction: 'desc' },
  });
  const { page, pageSize, search, dateFrom, dateTo, sort, direction } = list.query;
  const saved = list.query.filters;
  const register: SupplierRegister = saved.register === 'payments' || saved.register === 'all' ? saved.register : 'bills';
  const chosen: FilterValues = {
    search: search || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    supplierId: saved.supplierId || undefined,
    type: register === 'all' ? ((saved.type || undefined) as SupplierTransactionType | undefined) : undefined,
    includeRemoved: saved.includeRemoved === 'true',
  };
  // Every row, the totals, the export and the print come from this one query.
  const filters: FilterValues = {
    ...chosen,
    type: registerTypes[register] ?? chosen.type,
    sortBy: sort as FilterValues['sortBy'],
    sortOrder: direction,
    page,
    pageSize,
  };
  const ledger = useSupplierLedger(filters);
  list.clampPage(ledger.data?.pagination.totalPages);
  const suppliers = useSuppliers({ isActive: true, page: 1, pageSize: 100, sortBy: 'name', sortOrder: 'asc' });
  const mutations = useSupplierTransactionMutations();
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  // A supplier belongs to one branch: the choice does not follow the user to another.
  const [chosenIn, setChosenIn] = useState(branchKey);
  if (chosenIn !== branchKey) {
    setChosenIn(branchKey);
    setSelectedSupplierId('');
  }
  const [form, setForm] = useState<{ open: boolean; transaction: SupplierTransaction | null }>({ open: false, transaction: null });
  const [action, setAction] = useState<Action>(null);
  useRecordBranch(branchIdOf(form.transaction ?? action?.transaction));
  const activeSuppliers = suppliers.data?.items ?? [];
  const formSupplier = form.transaction?.supplier ?? activeSuppliers.find((supplier) => supplier.id === selectedSupplierId);

  const setFilters = (changes: Partial<FilterValues>) => {
    const next = { ...saved };
    for (const [key, value] of Object.entries(changes)) next[key] = value === undefined ? '' : String(value);
    list.update({ filters: next });
  };
  const startAdd = () => {
    const id = selectedSupplierId || chosen.supplierId || '';
    setSelectedSupplierId(id);
    if (!activeSuppliers.some((supplier) => supplier.id === id)) { toast.error('Select a supplier first / اختر مورّداً أولاً'); return; }
    setForm({ open: true, transaction: null });
  };
  const runAction = async (input: ProtectedActionInput) => {
    if (!action) return;
    if (action.kind === 'remove') await mutations.remove.mutateAsync({ id: action.transaction.id, input });
    else await mutations.restore.mutateAsync({ id: action.transaction.id, input });
  };

  const allRows = () => fetchAllRows(async (next, size) => {
    const result = await supplierLedgerApi.get({ ...filters, page: next, pageSize: size });
    return { items: result.items, totalPages: result.pagination.totalPages };
  });
  const printing = usePrintAll(allRows, () => toast.error('Print failed. Try again.'));
  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      const period = dateFrom || dateTo ? `${dateFrom || 'start'} to ${dateTo || 'today'}` : undefined;
      const name = register === 'all' ? 'supplier-ledger' : `supplier-${register}`;
      downloadCsv(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(supplierLedgerExportColumns, await allRows(), { period }));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };

  const rows = printing.rows ?? ledger.data?.items ?? [];
  const filtered = Boolean(chosen.search || chosen.dateFrom || chosen.dateTo || chosen.supplierId || chosen.type);
  const empty = filtered
    ? 'No supplier transactions match these filters / لا توجد حركات مورّدين مطابقة'
    : register === 'bills' ? 'No supplier bills yet / لا توجد فواتير'
      : register === 'payments' ? 'No supplier payments yet / لا توجد دفعات'
        : 'No supplier transactions yet / لا توجد حركات';

  const panel = (
    <div className="space-y-5">
      {ledger.data && <SupplierSummaryCards summary={ledger.data.summary} register={register} />}
      <TablePanel
        toolbar={
          <TableToolbar
            search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search / بحث', placeholder: 'Description or reference / الوصف أو المرجع', busy: ledger.isFetching }}
            dateRange={{ from: dateFrom, to: dateTo, onChange: (from, to) => list.update({ dateFrom: from, dateTo: to }) }}
            filter={{
              active: [chosen.supplierId, chosen.type, chosen.includeRemoved].filter(Boolean).length,
              content: (
                <SupplierLedgerFilters
                  filters={chosen}
                  suppliers={activeSuppliers}
                  showType={register === 'all'}
                  onChange={setFilters}
                  onClear={() => list.update({ filters: { register }, search: '', dateFrom: '', dateTo: '' })}
                />
              ),
            }}
            sort={{
              value: `${sort}:${direction}`,
              options: sortOptions,
              onChange: (value) => { const [by, order] = value.split(':'); list.update({ sort: by, direction: order as 'asc' | 'desc' }); },
            }}
            onRefresh={() => { void ledger.refetch(); }}
          />
        }
        footer={ledger.data && ledger.data.items.length ? <Pagination currentPage={page} totalPages={ledger.data.pagination.totalPages || 1} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
      >
        {ledger.isLoading ? (
          <p role="status" className="p-8 text-center text-slate-500">Loading supplier ledger... / جارٍ تحميل دفتر المورّدين</p>
        ) : ledger.isError ? (
          <div role="alert" className="space-y-2 p-8 text-center text-red-700">
            <p>Unable to load supplier ledger / تعذر تحميل دفتر المورّدين</p>
            <Button variant="secondary" onClick={() => { void ledger.refetch(); }}>Retry / إعادة المحاولة</Button>
          </div>
        ) : (
          <SupplierTransactionTable
            framed={false}
            register={register}
            items={rows}
            canMutate={canMutate}
            emptyState={<p className="p-8 text-center text-sm text-slate-500">{empty}</p>}
            onEdit={(transaction) => { setSelectedSupplierId(transaction.supplierId); setForm({ open: true, transaction }); }}
            onRemove={(transaction) => setAction({ kind: 'remove', transaction })}
            onRestore={(transaction) => setAction({ kind: 'restore', transaction })}
          />
        )}
      </TablePanel>
    </div>
  );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Supplier Ledger / دفتر حسابات المورّدين"
        description="Supplier debts, payments, credits, and adjustments / ديون ومدفوعات وأرصدة المورّدين"
        actions={
          <>
            {canMutate && (
              <>
                <select aria-label="Supplier for a new entry" value={selectedSupplierId} onChange={(event) => setSelectedSupplierId(event.target.value)} className="h-10 min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
                  <option value="">Select supplier / اختر المورّد</option>
                  {activeSuppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} - {supplier.phone}</option>)}
                </select>
                <Button icon={<Plus />} onClick={startAdd}>
                  {register === 'payments' ? 'Add Payment / إضافة دفعة' : 'Add Transaction / إضافة حركة'}
                </Button>
              </>
            )}
            <Button variant="secondary" icon={<Printer />} onClick={() => { void printing.print(); }}>Print</Button>
          </>
        }
        exports={ledger.data?.items.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined}
      />
      <Tabs
        label="Registers"
        value={register}
        onChange={(id) => list.update({ filters: { ...saved, register: id } })}
        tabs={[
          { id: 'bills', label: 'Bills / الفواتير', content: panel },
          { id: 'payments', label: 'Payments / الدفعات', content: panel },
          { id: 'all', label: 'All entries / كل الحركات', content: panel },
        ]}
      />
      {formSupplier && (
        <SupplierTransactionFormDialog
          open={form.open}
          supplier={formSupplier}
          transaction={form.transaction}
          prefill={!form.transaction && register === 'payments' ? paymentPrefill : null}
          onClose={() => setForm({ open: false, transaction: null })}
        />
      )}
      <SupplierActionDialog transaction={action?.transaction} open={Boolean(action)} title={action?.kind === 'remove' ? 'Remove Transaction / حذف الحركة' : 'Restore Transaction / استعادة الحركة'} confirmLabel="Confirm / تأكيد" onClose={() => setAction(null)} onConfirm={runAction} />
    </div>
  );
};
