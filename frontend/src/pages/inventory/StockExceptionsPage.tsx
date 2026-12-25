import { unitsText } from '../../features/inventory/utils/units';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  ArrowLeft, ArrowRightLeft, Ban, Check, ChevronDown, ChevronUp, ClipboardCheck, FileSpreadsheet, Hammer, PackageCheck, PackageSearch,
  PackageX, Receipt, ShoppingCart, Trash2, Truck, X,
  RefreshCw,
} from 'lucide-react';
import {
  Badge, Button, Card, FormField, IconButton, Modal, PageHeader, Pagination, Select, Table, titleColumn, TablePanel, Textarea, buttonClasses,
  downloadCsv, fetchAllRows, toCsv, type Column, type ExportColumn,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { formatUsdCost } from '../../../../shared/money-format';
import {
  closeReasonLabels, kindLabels, statusLabels, stockExceptionKeys, stockExceptionsApi,
  type MissingCloseReason, type NotSellableStatus, type StockException, type StockExceptionDetail, type StockExceptionKind,
} from '../../features/inventory/api/stock-exceptions.api';
import { StockError, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useStockExceptionSummary } from '../../features/inventory/hooks/useStockExceptions';

const AGE_OPTIONS = [
  { value: '', label: 'Any age' },
  { value: '7', label: 'Older than 7 days' },
  { value: '30', label: 'Older than 30 days' },
];
const STATUS_OPTIONS: Record<StockExceptionKind, Array<{ value: string; label: string }>> = {
  MISSING: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }],
  NOT_SELLABLE: [
    { value: 'open', label: 'Open' },
    { value: 'WAITING_REPAIR', label: statusLabels.WAITING_REPAIR },
    { value: 'SENT_TO_SUPPLIER', label: statusLabels.SENT_TO_SUPPLIER },
    { value: 'BACK_TO_STOCK', label: statusLabels.BACK_TO_STOCK },
    { value: 'WRITTEN_OFF', label: statusLabels.WRITTEN_OFF },
    { value: 'all', label: 'All' },
  ],
};

function StatusBadge({ row }: { row: Pick<StockException, 'kind' | 'status' | 'open' | 'overdue'> }) {
  const tone = row.kind === 'MISSING' ? (row.open ? 'danger' : 'success') : row.status === 'BACK_TO_STOCK' ? 'success' : row.status === 'WRITTEN_OFF' ? 'neutral' : 'warning';
  return <Badge tone={tone}>{statusLabels[row.status] ?? row.status}{row.overdue ? ' · 7+ days' : ''}</Badge>;
}

const statusText = (row: StockException) => `${statusLabels[row.status] ?? row.status}${row.overdue ? ' · 7+ days' : ''}`;
const heldValue = (row: StockException) => row.heldQuantity > 0 ? row.cost?.heldValueUsd ?? null : null;

/** The held value is exported only for someone who sees it on screen. */
export function exceptionExportColumns(admin: boolean): ExportColumn<StockException>[] {
  return [
    { header: 'Product', value: (row) => row.product.name },
    { header: 'Model', value: (row) => row.product.model, text: true },
    { header: 'SKU', value: (row) => row.product.sku, text: true },
    { header: 'Branch', value: (row) => row.branchName },
    { header: 'Place', value: (row) => row.warehouseName ?? '' },
    { header: 'Units', value: (row) => row.quantity },
    ...(admin ? [{ header: 'Value held (USD)', value: heldValue }] : []),
    { header: 'Reason', value: (row) => row.reason },
    { header: 'Reported by', value: (row) => row.source === 'IMPORT' ? 'From import' : row.reportedByName },
    { header: 'Reported', value: (row) => day(row.reportedAt) },
    { header: 'Age (days)', value: (row) => row.ageDays },
    { header: 'Status', value: statusText },
  ];
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB');
const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

export function StockExceptionsPage() {
  const scope = useStockBranch();
  const [params, setParams] = useSearchParams();
  const tab: StockExceptionKind = params.get('tab') === 'NOT_SELLABLE' ? 'NOT_SELLABLE' : 'MISSING';
  const status = params.get('status') ?? 'open';
  const age = params.get('age') ?? '';
  const branchId = scope.branchId ? '' : params.get('branch') ?? '';
  useEffect(() => {
    if (!scope.branchId || !params.has('branch')) return;
    const next = new URLSearchParams(params);
    next.delete('branch');
    setParams(next, { replace: true });
  }, [scope.branchId, params, setParams]);
  const productId = params.get('product') ?? '';
  const entryId = params.get('entry');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [tab, status, age, branchId, productId, scope.branchId]);
  const set = (patch: Record<string, string | null>) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(patch)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  }, { replace: true });
  const filters = { kind: tab, status, page, pageSize: 25, ...(branchId ? { branchId } : {}), ...(productId ? { productId } : {}), ...(age ? { olderThanDays: Number(age) } : {}) };
  const list = useQuery({ queryKey: stockExceptionKeys.list(filters), queryFn: () => stockExceptionsApi.list(filters) });
  const summary = useStockExceptionSummary();
  const allBranches = scope?.selection?.kind !== 'branch';
  const items = list.data?.items ?? [];
  const { user } = useAuth();
  // Only a real total may move the page: while loading there is none.
  const totalPages = list.data?.pagination.totalPages;
  if (totalPages !== undefined && page > Math.max(1, totalPages)) setPage(Math.max(1, totalPages));
  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      const rows = await fetchAllRows(async (next, pageSize) => {
        const result = await stockExceptionsApi.list({ ...filters, page: next, pageSize });
        return { items: result.items, totalPages: result.pagination.totalPages };
      });
      downloadCsv(`stock-exceptions-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(exceptionExportColumns(user?.role === 'ADMIN'), rows));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };
  const columns: Column<StockException>[] = [
    titleColumn({ header: 'Product', wrap: 'min-w-[9rem]', text: (row) => row.product.name, name: (row) => <bdi className="font-semibold text-slate-900">{row.product.name}</bdi>, note: (row) => row.product.model && <span className="block text-xs text-slate-500" dir="ltr">{row.product.model}</span> }),
    { header: 'Branch', accessor: (row) => <div><bdi>{row.branchName}</bdi>{row.warehouseName && <bdi className="block text-xs text-slate-500">{row.warehouseName}</bdi>}</div> },
    { header: 'Units', align: 'end', accessor: (row) => <div className={`font-semibold ${row.kind === 'MISSING' ? 'text-red-700' : ''}`}>{row.quantity}{heldValue(row) && <span className="block text-xs font-normal text-slate-500">{formatUsdCost(heldValue(row)!)}</span>}</div> },
    { header: 'Reason', accessor: (row) => <bdi dir="auto" className="line-clamp-2 max-w-[16rem]">{row.reason}</bdi> },
    { header: 'Reported', accessor: (row) => <div className="text-xs text-slate-600">{row.source === 'IMPORT' ? 'From import' : <bdi>{row.reportedByName}</bdi>}<span className="block text-slate-500">{day(row.reportedAt)}</span></div> },
    { header: 'Age', accessor: (row) => <span className="whitespace-nowrap tabular-nums">{days(row.ageDays)}</span> },
    { header: 'Status', accessor: (row) => <StatusBadge row={row} /> },
  ];

  return <div className="space-y-5">
    <PageHeader title="Stock exceptions" icon={<PackageX />}
      actions={<Link to="/inventory" className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Inventory</Link>}
      print
      exports={list.data?.items.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined} />
    {summary.data && <div className="grid gap-3 sm:grid-cols-2">
      <Card dense className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-red-700"><PackageSearch className="h-5 w-5" aria-hidden="true" /></span>
        <div><p className="text-xs font-medium text-slate-500">Missing</p><p className="text-2xl font-bold tabular-nums text-slate-900">{summary.data.openMissingUnits}<span className="ms-1 text-sm font-medium text-slate-500">{summary.data.openMissingUnits === 1 ? 'unit' : 'units'}</span></p></div>
      </Card>
      <Card dense className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-amber-700"><Ban className="h-5 w-5" aria-hidden="true" /></span>
        <div><p className="text-xs font-medium text-slate-500">Not sellable</p><p className="text-2xl font-bold tabular-nums text-slate-900">{summary.data.openNotSellableUnits}<span className="ms-1 text-sm font-medium text-slate-500">{summary.data.openNotSellableUnits === 1 ? 'unit' : 'units'}</span></p></div>
      </Card>
    </div>}
    <div role="tablist" aria-label="Exception lists" className="flex flex-wrap gap-2">
      {(['MISSING', 'NOT_SELLABLE'] as const).map(kind => {
        const count = kind === 'MISSING' ? summary.data?.openMissing : summary.data?.openNotSellable;
        const selected = tab === kind;
        return <button key={kind} role="tab" type="button" aria-selected={selected} onClick={() => set({ tab: kind, status: null })}
          className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold ${selected ? kind === 'MISSING' ? 'border-red-300 bg-red-50 text-red-800' : 'border-brand-300 bg-brand-50 text-brand-800' : 'border-slate-200 bg-white text-slate-700'}`}>
          {kind === 'MISSING' ? <PackageX className="h-4 w-4" /> : <Ban className="h-4 w-4" />}{kindLabels[kind]}
          {count !== undefined && <span className="rounded-md bg-white px-2 py-0.5 tabular-nums ring-1 ring-slate-200">{count}</span>}
        </button>;
      })}
    </div>
    {tab === 'MISSING' && (summary.data?.overdueMissing ?? 0) > 0 && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{summary.data!.overdueMissing} missing {summary.data!.overdueMissing === 1 ? 'entry is' : 'entries are'} older than {summary.data!.overdueDays} days.</p>}
    <TablePanel
      toolbar={<div className="no-print flex flex-wrap items-center gap-2">
        <Select aria-label="Branch" className="w-48" value={allBranches ? branchId : scope.branchId ?? ''} disabled={!allBranches} onChange={e => set({ branch: e.target.value || null })}>
          {allBranches && <option value="">All my branches</option>}
          {(scope?.branches ?? []).filter(row => allBranches || row.id === scope.branchId).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>
        <Select aria-label="Status" className="w-48" value={status} onChange={e => set({ status: e.target.value === 'open' ? null : e.target.value })}>{STATUS_OPTIONS[tab].map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
        <Select aria-label="Age" className="w-48" value={age} onChange={e => set({ age: e.target.value || null })}>{AGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
        {productId && <Button variant="secondary" size="sm" icon={<X />} aria-label="Show all products" onClick={() => set({ product: null })}>One product only</Button>}
        <IconButton label="Refresh" variant="secondary" className="ms-auto" icon={<RefreshCw />} onClick={() => { void list.refetch(); }} />
      </div>}
      footer={list.data ? <Pagination currentPage={page} totalPages={list.data.pagination.totalPages || 1} onPageChange={setPage} /> : undefined}
    >
      {list.isLoading && <p role="status" className="p-6 text-slate-500">Loading entries…</p>}
      {list.isError && <div className="space-y-2"><StockError error={list.error} /><Button variant="secondary" onClick={() => list.refetch()}>Retry</Button></div>}
      {list.data && <Table
        framed={false}
        data={items}
        columns={columns}
        keyExtractor={(row) => row.id}
        onRowClick={(row) => set({ entry: row.id })}
        rowActions={(row) => [{ label: 'Review', icon: ClipboardCheck, onSelect: () => set({ entry: row.id }) }]}
        rowActionsLabel={(row) => `Actions for ${row.product.name}`}
        emptyState={<p className="p-8 text-center text-sm text-slate-500">{tab === 'MISSING' ? 'Nothing missing here.' : 'Nothing set aside here.'}</p>}
      />}
    </TablePanel>
    {entryId && <EntryDialog id={entryId} onClose={() => set({ entry: null })} />}
  </div>;
}

function EntryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useQuery({ queryKey: stockExceptionKeys.detail(id), queryFn: () => stockExceptionsApi.get(id) });
  const row = query.data;
  if (row) return <EntryModal key={`${row.id}-${row.status}`} row={row} onClose={onClose} />;
  return <Modal isOpen onClose={onClose} size="lg" title="Stock exception">
    {query.isLoading && <p role="status">Loading…</p>}
    {query.isError && <StockError error={query.error} />}
  </Modal>;
}

function useEntryMutation<T>(fn: (input: T) => Promise<unknown>, success: string, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory'] }), client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['sales-orders'] })]);
      toast.success(success);
      onDone();
    },
  });
}

type Choice = { id: string; title: string; line: string; icon: typeof Check; tone: 'good' | 'neutral' | 'bad' };
const MISSING_CHOICES: Choice[] = [
  { id: 'FOUND', title: 'Found', line: 'The units turned up and go back on sale.', icon: PackageCheck, tone: 'good' },
  { id: 'SALE', title: 'Sold', line: 'They were sold; link the sale.', icon: ShoppingCart, tone: 'neutral' },
  { id: 'LOST', title: 'Lost', line: 'They are gone; the loss is written off.', icon: Trash2, tone: 'bad' },
];
const STATUS_CHOICES: Record<NotSellableStatus, Choice> = {
  BACK_TO_STOCK: { id: 'BACK_TO_STOCK', title: 'Back to stock', line: 'Repaired or fine; sell them again.', icon: PackageCheck, tone: 'good' },
  WAITING_REPAIR: { id: 'WAITING_REPAIR', title: 'Waiting for repair', line: 'Still set aside, waiting at the shop.', icon: Hammer, tone: 'neutral' },
  SENT_TO_SUPPLIER: { id: 'SENT_TO_SUPPLIER', title: 'Sent to supplier', line: 'Returned to the supplier for repair or credit.', icon: Truck, tone: 'neutral' },
  WRITTEN_OFF: { id: 'WRITTEN_OFF', title: 'Written off', line: 'Beyond use; the loss is posted.', icon: Trash2, tone: 'bad' },
};

function EntryModal({ row, onClose }: { row: StockExceptionDetail; onClose: () => void }) {
  const { user } = useAuth();
  const scope = useStockBranch();
  const inBranch = scope.canWrite && scope.branchId === row.branchId;
  const canMove = row.kind === 'NOT_SELLABLE' && row.open && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT');
  const canClose = row.kind === 'MISSING' && row.open && user?.role === 'ADMIN';
  const canAct = canMove || canClose;
  const [choice, setChoice] = useState('');
  const [note, setNote] = useState('');
  const [salesOrderId, setSalesOrderId] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const needsSale = canClose && choice === 'SALE' && row.heldQuantity > 0;
  const candidates = useQuery({ queryKey: stockExceptionKeys.saleCandidates(row.id), queryFn: () => stockExceptionsApi.saleCandidates(row.id), enabled: needsSale });
  const close = useEntryMutation((input: { reason: MissingCloseReason; note: string | null; salesOrderId: string | null }) => stockExceptionsApi.close(row.id, input), 'Missing entry closed', onClose);
  const move = useEntryMutation((input: { status: NotSellableStatus; note: string | null }) => stockExceptionsApi.changeStatus(row.id, input), 'Status saved', onClose);
  const mutation = canClose ? close : move;
  const saving = useRef(false);
  const release = { onSettled: () => { saving.current = false; } };
  const choices: Choice[] = canClose
    ? MISSING_CHOICES
    : (['BACK_TO_STOCK', 'WAITING_REPAIR', 'SENT_TO_SUPPLIER', 'WRITTEN_OFF'] as const)
      .filter(value => value !== row.status && (value !== 'WRITTEN_OFF' || user?.role === 'ADMIN'))
      .map(value => STATUS_CHOICES[value]);
  const picked = choices.find(item => item.id === choice);
  const valid = Boolean(picked) && (!needsSale || Boolean(salesOrderId));
  const confirm = () => {
    if (!picked || saving.current) return;
    saving.current = true;
    if (canClose) close.mutate({ reason: picked.id as MissingCloseReason, note: note.trim() || null, salesOrderId: needsSale ? salesOrderId : null }, release);
    else move.mutate({ status: picked.id as NotSellableStatus, note: note.trim() || null }, release);
  };
  const canSwitch = !inBranch && (scope.branches ?? []).some(branch => branch.id === row.branchId && branch.isActive);
  const held = row.heldQuantity;

  return <Modal isOpen onClose={onClose} size="lg" title={row.product.name}
    description={`${row.product.model ? `${row.product.model} · ` : ''}${row.branchName}${row.warehouseName ? ` · ${row.warehouseName}` : ''} · ${kindLabels[row.kind]}`}
    footer={canAct && inBranch
      ? <><Button variant="secondary" icon={<X />} onClick={onClose}>Cancel</Button>
        <Button variant={picked?.tone === 'bad' ? 'danger' : 'primary'} icon={<Check />} disabled={!valid} isLoading={mutation.isPending} onClick={confirm}>{picked ? (picked.id === 'SALE' ? 'Link sale' : picked.id === 'BACK_TO_STOCK' || picked.id === 'FOUND' ? 'Return to stock' : picked.tone === 'bad' ? 'Write off' : 'Save status') : 'Confirm'}</Button></>
      : <Button variant="secondary" icon={<X />} onClick={onClose}>Close</Button>}>
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2"><StatusBadge row={row} />{row.source === 'IMPORT' && <Badge tone="neutral">From import</Badge>}</div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Units</dt><dd className="font-semibold tabular-nums">{row.quantity}{held !== row.quantity && <span className="ms-2 text-xs font-normal text-slate-500">held now: {held}</span>}</dd></div>
        <div><dt className="text-xs text-slate-500">Reported</dt><dd><bdi>{row.reportedByName}</bdi> · {when(row.reportedAt)}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Reason</dt><dd className="whitespace-pre-wrap" dir="auto">{row.reason}</dd></div>
        {row.notes && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Notes</dt><dd className="whitespace-pre-wrap" dir="auto">{row.notes}</dd></div>}
        {row.cost && <div><dt className="text-xs text-slate-500">Value held</dt><dd className="tabular-nums">{row.cost.heldValueUsd ? formatUsdCost(row.cost.heldValueUsd) : '—'}</dd></div>}
        {row.cost?.lossUsd && <div><dt className="text-xs text-slate-500">Written off</dt><dd className="tabular-nums text-red-700">{formatUsdCost(row.cost.lossUsd)}</dd></div>}
        {row.closeReason && <div><dt className="text-xs text-slate-500">Closed as</dt><dd>{closeReasonLabels[row.closeReason]}{row.salesOrderId && <> · <Link className={buttonClasses('secondary', 'sm', 'ms-1')} to={`/sales-orders/${row.salesOrderId}`}><Receipt className="h-3.5 w-3.5" aria-hidden="true" /><bdi dir="ltr">{row.salesOrderNumber}</bdi></Link></>}</dd></div>}
      </dl>
      {row.open && <div className="flex flex-wrap gap-2">
        <Link className={buttonClasses('secondary', 'sm')} to={`/inventory?product=${row.productId}`}><ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />Count stock</Link>
        <Link className={buttonClasses('secondary', 'sm')} to={`/inventory/transfers/new?product=${row.productId}`}><ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />Transfer stock</Link>
      </div>}

      {canAct && !inBranch && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <span>This entry belongs to <bdi className="font-semibold">{row.branchName}</bdi>. Switch to that branch to change it.</span>
        {canSwitch && <Button variant="secondary" size="sm" icon={<ArrowRightLeft />} onClick={() => scope.select?.({ kind: 'branch', branchId: row.branchId })}>Switch to <bdi>{row.branchName}</bdi></Button>}
      </div>}
      {row.kind === 'MISSING' && row.open && user?.role !== 'ADMIN' && <p className="text-sm text-slate-600">Only an admin closes a missing entry.</p>}

      {canAct && inBranch && <section aria-label="What happened?" className="space-y-3">
        <h3 className="font-semibold">What happened?</h3>
        <div role="radiogroup" aria-label="What happened?" className={`grid gap-2 ${choices.length > 3 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          {choices.map(item => {
            const Icon = item.icon;
            const on = choice === item.id;
            return <button key={item.id} type="button" role="radio" aria-checked={on} onClick={() => { setChoice(item.id); setSalesOrderId(''); }}
              className={`flex min-h-[4.5rem] items-start gap-3 rounded-lg border p-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 ${on ? item.tone === 'bad' ? 'border-red-400 bg-red-50' : item.tone === 'good' ? 'border-emerald-400 bg-emerald-50' : 'border-brand-400 bg-brand-50' : 'border-slate-200 bg-white hover:border-brand-300'}`}>
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${item.tone === 'bad' ? 'text-red-700' : item.tone === 'good' ? 'text-emerald-700' : 'text-brand-700'}`} aria-hidden="true" />
              <span className="min-w-0"><span className="block text-sm font-semibold">{item.title}</span><span className="block text-xs text-slate-600">{item.line}</span></span>
            </button>;
          })}
        </div>
        {picked && <div className="space-y-3">
          {held === 0 && canClose && <p className="text-sm text-slate-600">This entry came from an import and holds no units. Closing it moves no stock and no money.</p>}
          {picked.id === 'FOUND' && held > 0 && <p className="text-sm text-emerald-800">The {unitsText(held)} {held === 1 ? 'returns' : 'return'} to sellable stock in <bdi>{row.branchName}</bdi>. If they turned up in another branch, close as found here, then transfer.</p>}
          {picked.id === 'LOST' && held > 0 && <p className="text-sm text-red-800">The {unitsText(held)} {held === 1 ? 'is' : 'are'} written off as a stock loss{row.cost?.heldValueUsd ? ` (${formatUsdCost(row.cost.heldValueUsd)})` : ''}.</p>}
          {picked.id === 'BACK_TO_STOCK' && <p className="text-sm text-emerald-800">The {unitsText(held)} {held === 1 ? 'returns' : 'return'} to sellable stock.</p>}
          {picked.id === 'WRITTEN_OFF' && <p className="text-sm text-red-800">The {unitsText(held)} {held === 1 ? 'is' : 'are'} written off as damage or loss{row.cost?.heldValueUsd ? ` (${formatUsdCost(row.cost.heldValueUsd)})` : ''}. This posts a stock loss.</p>}
          {needsSale && <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>Record the sale first, then pick it here. The held units are used for that sale.</p>
              <Link className={buttonClasses('secondary', 'sm')} to={`/sales-orders?productId=${row.productId}`}><ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />Create the sale</Link>
            </div>
            {candidates.isLoading && <p role="status">Looking for matching sales…</p>}
            {candidates.isError && <StockError error={candidates.error} />}
            {candidates.data && (candidates.data.length
              ? <FormField label={`Sale with ${held} × this product`} required>{field => <Select {...field} value={salesOrderId} onChange={e => setSalesOrderId(e.target.value)}><option value="">Choose the sale</option>{candidates.data.map(order => <option key={order.id} value={order.id}>{order.orderNumber} · {order.orderDate} · {order.customerName ?? '—'} · {order.total} {order.currency}</option>)}</Select>}</FormField>
              : <p className="text-amber-900">No sale in <bdi>{row.branchName}</bdi> has an undelivered line of exactly {held} of this product yet.</p>)}
          </div>}
          <FormField label="Note (optional)">{field => <Textarea {...field} dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />}</FormField>
        </div>}
        {mutation.isError && <StockError error={mutation.error} />}
      </section>}

      <section>
        <Button variant="ghost" size="sm" icon={showHistory ? <ChevronUp /> : <ChevronDown />} aria-expanded={showHistory} onClick={() => setShowHistory(value => !value)}>History ({row.events.length})</Button>
        {showHistory && <ol className="mt-2 space-y-2 text-sm">{row.events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-2"><span>{event.action === 'REPORTED' ? 'Reported' : event.action === 'CLOSED' ? 'Closed' : 'Status'} · {statusLabels[event.toStatus] ?? event.toStatusLabel} · <bdi>{event.byName}</bdi>{event.note && <span className="block whitespace-pre-wrap text-slate-600" dir="auto">{event.note}</span>}</span><time className="text-slate-500">{when(event.at)}</time></li>)}</ol>}
      </section>
    </div>
  </Modal>;
}
