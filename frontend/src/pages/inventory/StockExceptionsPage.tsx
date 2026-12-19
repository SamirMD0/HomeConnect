import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Ban, PackageX } from 'lucide-react';
import { Badge, Button, Card, FormField, Modal, PageHeader, Pagination, Select, Textarea } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { formatUsdCost } from '../../../../shared/money-format';
import {
  closeReasonLabels, kindLabels, statusLabels, stockExceptionKeys, stockExceptionsApi,
  type MissingCloseReason, type NotSellableStatus, type StockException, type StockExceptionDetail, type StockExceptionKind,
} from '../../features/inventory/api/stock-exceptions.api';
import { StockError, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useStockExceptionSummary } from '../../features/inventory/hooks/useStockExceptions';

const AGE_OPTIONS = [
  { value: '', label: 'Any age / أي عمر' },
  { value: '7', label: 'Older than 7 days / أقدم من ٧ أيام' },
  { value: '30', label: 'Older than 30 days / أقدم من ٣٠ يومًا' },
];
const STATUS_OPTIONS: Record<StockExceptionKind, Array<{ value: string; label: string }>> = {
  MISSING: [{ value: 'open', label: 'Open / مفتوح' }, { value: 'closed', label: 'Closed / مغلق' }, { value: 'all', label: 'All / الكل' }],
  NOT_SELLABLE: [
    { value: 'open', label: 'Open / مفتوح' },
    { value: 'WAITING_REPAIR', label: statusLabels.WAITING_REPAIR },
    { value: 'SENT_TO_SUPPLIER', label: statusLabels.SENT_TO_SUPPLIER },
    { value: 'BACK_TO_STOCK', label: statusLabels.BACK_TO_STOCK },
    { value: 'WRITTEN_OFF', label: statusLabels.WRITTEN_OFF },
    { value: 'all', label: 'All / الكل' },
  ],
};

function StatusBadge({ row }: { row: Pick<StockException, 'kind' | 'status' | 'open' | 'overdue'> }) {
  const tone = row.kind === 'MISSING' ? (row.open ? 'danger' : 'success') : row.status === 'BACK_TO_STOCK' ? 'success' : row.status === 'WRITTEN_OFF' ? 'neutral' : 'warning';
  return <Badge tone={tone}>{statusLabels[row.status] ?? row.status}{row.overdue ? ' · 7+ days / ٧+ أيام' : ''}</Badge>;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB');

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

  return <div className="space-y-5">
    <Link to="/inventory" className="text-sm font-semibold text-brand-700">Inventory / المخزون</Link>
    <PageHeader title={{ en: 'Stock exceptions', ar: 'استثناءات المخزون' }} icon={<PackageX />}
      description="Units out of sellable stock with a reason: missing until checked, or not sellable until repaired. Report them from a product's stock. / وحدات خارج المخزون القابل للبيع مع السبب. سجّلها من مخزون المنتج." />
    {summary.data && <p className="text-sm tabular-nums">Missing <strong>{summary.data.openMissingUnits}</strong> units · Held <strong>{summary.data.heldUnits}</strong> units (includes missing units held aside)</p>}
    <div role="tablist" aria-label="Exception lists / قوائم الاستثناءات" className="flex flex-wrap gap-2">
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
    {tab === 'MISSING' && (summary.data?.overdueMissing ?? 0) > 0 && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{summary.data!.overdueMissing} missing {summary.data!.overdueMissing === 1 ? 'entry is' : 'entries are'} older than {summary.data!.overdueDays} days. / سجلات ناقصة أقدم من {summary.data!.overdueDays} أيام: {summary.data!.overdueMissing}</p>}
    <Card dense><div className="grid gap-3 sm:grid-cols-3">
      <FormField label="Branch / الفرع">{field => <Select {...field} value={allBranches ? branchId : scope.branchId ?? ''} disabled={!allBranches} onChange={e => set({ branch: e.target.value || null })}>
        {allBranches && <option value="">All my branches / كل فروعي</option>}
        {(scope?.branches ?? []).filter(row => allBranches || row.id === scope.branchId).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </Select>}</FormField>
      <FormField label="Status / الحالة">{field => <Select {...field} value={status} onChange={e => set({ status: e.target.value === 'open' ? null : e.target.value })}>{STATUS_OPTIONS[tab].map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>}</FormField>
      <FormField label="Age / العمر">{field => <Select {...field} value={age} onChange={e => set({ age: e.target.value || null })}>{AGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>}</FormField>
    </div>
    {productId && <p className="mt-3 text-sm">One product only / منتج واحد فقط · <button type="button" className="font-semibold text-brand-700 underline" onClick={() => set({ product: null })}>Show all products / عرض كل المنتجات</button></p>}
    </Card>
    {list.isLoading && <Card role="status">Loading entries… / جارٍ تحميل السجلات…</Card>}
    {list.isError && <><StockError error={list.error} /><Button variant="secondary" onClick={() => list.refetch()}>Retry / إعادة المحاولة</Button></>}
    {list.data && <Card variant="flush">
      {!list.data.items.length && <p className="p-8 text-center text-sm text-slate-500">{tab === 'MISSING' ? 'Nothing missing here. / لا يوجد نقص هنا.' : 'Nothing set aside here. / لا يوجد شيء جانبًا هنا.'}</p>}
      <ul className="divide-y divide-slate-100">{list.data.items.map(row => <li key={row.id}>
        <button type="button" onClick={() => set({ entry: row.id })} className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-start hover:bg-slate-50 focus-visible:outline-brand-500">
          <div className="min-w-0">
            <bdi className="font-semibold">{row.product.name}</bdi>{row.product.model && <span className="ms-2 text-xs text-slate-500" dir="ltr">{row.product.model}</span>}
            <p className="mt-1 text-sm"><span className={`font-semibold tabular-nums ${row.kind === 'MISSING' ? 'text-red-700' : ''}`}>{row.quantity} units / وحدة</span><span className="mx-2">·</span><bdi>{row.branchName}</bdi><span className="mx-2">·</span><bdi dir="auto">{row.reason}</bdi></p>
            <p className="mt-1 text-xs text-slate-500">{row.source === 'IMPORT' ? 'From import / من الاستيراد' : <>Reported by / سجّله <bdi>{row.reportedByName}</bdi></>} · {new Date(row.reportedAt).toLocaleDateString('en-GB')} · {row.ageDays} {row.ageDays === 1 ? 'day' : 'days'} / يوم{row.cost?.heldValueUsd && row.heldQuantity > 0 ? <> · <span className="tabular-nums">{formatUsdCost(row.cost.heldValueUsd)}</span></> : null}</p>
          </div>
          <StatusBadge row={row} />
        </button>
      </li>)}</ul>
      <Pagination currentPage={page} totalPages={list.data.pagination.totalPages || 1} onPageChange={setPage} />
    </Card>}
    {entryId && <EntryDialog id={entryId} onClose={() => set({ entry: null })} />}
  </div>;
}

function EntryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useQuery({ queryKey: stockExceptionKeys.detail(id), queryFn: () => stockExceptionsApi.get(id) });
  const row = query.data;
  return <Modal isOpen onClose={onClose} size="lg" title={row ? `${row.kind === 'MISSING' ? 'Missing – to check' : 'Not sellable'}: ${row.product.name}` : 'Stock exception / استثناء مخزون'} description={row ? `${row.branchName} · ${row.quantity} units / وحدة` : undefined}>
    {query.isLoading && <p role="status">Loading… / جارٍ التحميل…</p>}
    {query.isError && <StockError error={query.error} />}
    {row && <EntryBody key={`${row.id}-${row.status}`} row={row} onDone={onClose} />}
  </Modal>;
}

function EntryBody({ row, onDone }: { row: StockExceptionDetail; onDone: () => void }) {
  const { user } = useAuth();
  const scope = useStockBranch();
  const inBranch = scope.canWrite && scope.branchId === row.branchId;
  const canMove = row.kind === 'NOT_SELLABLE' && row.open && (user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT');
  const canClose = row.kind === 'MISSING' && row.open && user?.role === 'ADMIN';
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3"><StatusBadge row={row} />{row.source === 'IMPORT' && <Badge tone="neutral">From import / من الاستيراد</Badge>}</div>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-slate-500">Units / الوحدات</dt><dd className="font-semibold tabular-nums">{row.quantity}{row.heldQuantity !== row.quantity && <span className="ms-2 text-xs font-normal text-slate-500">held now / محجوز الآن: {row.heldQuantity}</span>}</dd></div>
      <div><dt className="text-xs text-slate-500">Reported / سُجّل</dt><dd><bdi>{row.reportedByName}</bdi> · {when(row.reportedAt)}</dd></div>
      <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Reason / السبب</dt><dd className="whitespace-pre-wrap" dir="auto">{row.reason}</dd></div>
      {row.notes && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Notes / ملاحظات</dt><dd className="whitespace-pre-wrap" dir="auto">{row.notes}</dd></div>}
      {row.cost && <div><dt className="text-xs text-slate-500">Value held / القيمة المحجوزة</dt><dd className="tabular-nums">{row.cost.heldValueUsd ? formatUsdCost(row.cost.heldValueUsd) : '—'}</dd></div>}
      {row.cost?.lossUsd && <div><dt className="text-xs text-slate-500">Written off / المشطوب</dt><dd className="tabular-nums text-red-700">{formatUsdCost(row.cost.lossUsd)}</dd></div>}
      {row.closeReason && <div><dt className="text-xs text-slate-500">Closed as / أُغلق كـ</dt><dd>{closeReasonLabels[row.closeReason]}{row.salesOrderId && <> · <Link className="text-brand-700 underline" to={`/sales-orders/${row.salesOrderId}`}><bdi dir="ltr">{row.salesOrderNumber}</bdi></Link></>}</dd></div>}
    </dl>
    <div className="flex flex-wrap gap-3 text-sm">
      <Link className="font-semibold text-brand-700 underline" to={`/inventory?product=${row.productId}`}>Count it / جرده</Link>
      <Link className="font-semibold text-brand-700 underline" to="/inventory/transfers/new">In another branch → transfer / في فرع آخر ← تحويل</Link>
    </div>
    {(canMove || canClose) && !inBranch && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Choose the branch <bdi className="font-semibold">{row.branchName}</bdi> at the top to change this entry. / اختر الفرع من الأعلى لتعديل هذا السجل.</p>}
    {canMove && inBranch && <StatusForm row={row} onDone={onDone} />}
    {canClose && inBranch && <CloseForm row={row} onDone={onDone} />}
    {row.kind === 'MISSING' && row.open && user?.role !== 'ADMIN' && <p className="text-sm text-slate-600">Only an admin closes a missing entry. / فقط المسؤول يغلق سجل النقص.</p>}
    <section><h3 className="mb-2 font-semibold">History / السجل</h3><ol className="space-y-2 text-sm">{row.events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-2"><span>{event.action === 'REPORTED' ? 'Reported / سُجّل' : event.action === 'CLOSED' ? 'Closed / أُغلق' : 'Status / الحالة'} · {statusLabels[event.toStatus] ?? event.toStatusLabel} · <bdi>{event.byName}</bdi>{event.note && <span className="block whitespace-pre-wrap text-slate-600" dir="auto">{event.note}</span>}</span><time className="text-slate-500">{when(event.at)}</time></li>)}</ol></section>
  </div>;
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

function StatusForm({ row, onDone }: { row: StockExceptionDetail; onDone: () => void }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<NotSellableStatus | ''>('');
  const [note, setNote] = useState('');
  const mutation = useEntryMutation((input: { status: NotSellableStatus; note: string | null }) => stockExceptionsApi.changeStatus(row.id, input), 'Status saved / حُفظت الحالة', onDone);
  const options = (['WAITING_REPAIR', 'SENT_TO_SUPPLIER', 'BACK_TO_STOCK', 'WRITTEN_OFF'] as const).filter(value => value !== row.status && (value !== 'WRITTEN_OFF' || user?.role === 'ADMIN'));
  return <Card dense className="space-y-3">
    <h3 className="font-semibold">Change status / تغيير الحالة</h3>
    <FormField label="New status / الحالة الجديدة" required>{field => <Select {...field} value={status} onChange={e => setStatus(e.target.value as NotSellableStatus)}><option value="">Choose / اختر</option>{options.map(value => <option key={value} value={value}>{statusLabels[value]}</option>)}</Select>}</FormField>
    {status === 'BACK_TO_STOCK' && <p className="text-sm text-emerald-800">The {row.heldQuantity} units return to sellable stock. / تعود الوحدات إلى المخزون القابل للبيع.</p>}
    {status === 'WRITTEN_OFF' && <p className="text-sm text-red-800">The {row.heldQuantity} units are written off as damage/loss{row.cost?.heldValueUsd ? ` (${formatUsdCost(row.cost.heldValueUsd)})` : ''}. This posts a stock loss. / تُشطب الوحدات كتلف أو فقدان وتُسجّل خسارة مخزون.</p>}
    <FormField label="Note (optional) / ملاحظة (اختياري)">{field => <Textarea {...field} dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />}</FormField>
    {mutation.isError && <StockError error={mutation.error} />}
    <Button variant={status === 'WRITTEN_OFF' ? 'danger' : 'primary'} disabled={!status} isLoading={mutation.isPending} onClick={() => status && mutation.mutate({ status, note: note.trim() || null })}>Save status / حفظ الحالة</Button>
  </Card>;
}

function CloseForm({ row, onDone }: { row: StockExceptionDetail; onDone: () => void }) {
  const [reason, setReason] = useState<MissingCloseReason | ''>('');
  const [note, setNote] = useState('');
  const [salesOrderId, setSalesOrderId] = useState('');
  const needsSale = reason === 'SALE' && row.heldQuantity > 0;
  const candidates = useQuery({ queryKey: stockExceptionKeys.saleCandidates(row.id), queryFn: () => stockExceptionsApi.saleCandidates(row.id), enabled: needsSale });
  const mutation = useEntryMutation((input: { reason: MissingCloseReason; note: string | null; salesOrderId: string | null }) => stockExceptionsApi.close(row.id, input), 'Missing entry closed / أُغلق سجل النقص', onDone);
  const valid = Boolean(reason) && (!needsSale || Boolean(salesOrderId));
  return <Card dense className="space-y-3">
    <h3 className="font-semibold">Close this entry / إغلاق السجل</h3>
    <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="sr-only">Reason / السبب</legend>
      {(['FOUND', 'SALE', 'LOST'] as const).map(value => <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${reason === value ? value === 'LOST' ? 'border-red-400 bg-red-50' : value === 'FOUND' ? 'border-emerald-400 bg-emerald-50' : 'border-brand-400 bg-brand-50' : 'border-slate-200'}`}>
        <input type="radio" name="close-reason" value={value} checked={reason === value} onChange={() => { setReason(value); setSalesOrderId(''); }} />{closeReasonLabels[value]}
      </label>)}
    </fieldset>
    {row.heldQuantity === 0 && reason && <p className="text-sm text-slate-600">This entry came from an import and holds no units. Closing it moves no stock and no money. / هذا السجل من الاستيراد ولا يحجز وحدات؛ إغلاقه لا يحرك مخزونًا ولا مالًا.</p>}
    {reason === 'FOUND' && row.heldQuantity > 0 && <p className="text-sm text-emerald-800">The {row.heldQuantity} units return to sellable stock in <bdi>{row.branchName}</bdi>. If they turned up in another branch, close as found here, then transfer. / تعود الوحدات إلى المخزون القابل للبيع.</p>}
    {reason === 'LOST' && row.heldQuantity > 0 && <p className="text-sm text-red-800">The {row.heldQuantity} units are written off as a stock loss{row.cost?.heldValueUsd ? ` (${formatUsdCost(row.cost.heldValueUsd)})` : ''}. / تُشطب الوحدات كخسارة مخزون.</p>}
    {needsSale && <div className="space-y-2 text-sm">
      <p>Record the sale first, then pick it here. The held units are used for that sale. / سجّل البيع أولًا ثم اختره هنا. تُستخدم الوحدات المحجوزة لهذا البيع.</p>
      <Link className="font-semibold text-brand-700 underline" to={`/sales-orders?productId=${row.productId}`}>Create the sale / إنشاء البيع</Link>
      {candidates.isLoading && <p role="status">Looking for matching sales… / البحث عن مبيعات مطابقة…</p>}
      {candidates.isError && <StockError error={candidates.error} />}
      {candidates.data && (candidates.data.length
        ? <FormField label={`Sale with ${row.heldQuantity} × this product / بيع يحوي ${row.heldQuantity} من هذا المنتج`} required>{field => <Select {...field} value={salesOrderId} onChange={e => setSalesOrderId(e.target.value)}><option value="">Choose the sale / اختر البيع</option>{candidates.data.map(order => <option key={order.id} value={order.id}>{order.orderNumber} · {order.orderDate} · {order.customerName ?? '—'} · {order.total} {order.currency}</option>)}</Select>}</FormField>
        : <p className="text-amber-900">No sale in <bdi>{row.branchName}</bdi> has an undelivered line of exactly {row.heldQuantity} of this product yet. / لا يوجد بيع مطابق بعد.</p>)}
    </div>}
    <FormField label="Note (optional) / ملاحظة (اختياري)">{field => <Textarea {...field} dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />}</FormField>
    {mutation.isError && <StockError error={mutation.error} />}
    <Button variant={reason === 'LOST' ? 'danger' : 'primary'} disabled={!valid} isLoading={mutation.isPending} onClick={() => reason && mutation.mutate({ reason, note: note.trim() || null, salesOrderId: needsSale ? salesOrderId : null })}>Close entry / إغلاق السجل</Button>
  </Card>;
}
