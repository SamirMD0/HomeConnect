import { displayModel } from '../../../../shared/product-model';
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, FormField, Input, PageHeader, Pagination, Select, Textarea, buttonClasses } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { branchStockApi, type StockTransfer } from '../../features/inventory/api/branch-stock.api';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { productsApi } from '../../features/products/api/products.api';
import { ProductPicker } from '../../features/products/components/ProductPicker';
import { useProduct } from '../../features/products/hooks/useProducts';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';

const transferKey = ['inventory', 'transfers'] as const;
const statusLabels = { DRAFT: 'Draft / مسودة', SENT: 'In transit / بالطريق', RECEIVED: 'Received / مستلم', CANCELLED: 'Cancelled / ملغى' };
function TransferStatus({ status }: { status: StockTransfer['status'] }) { return <Badge tone={status === 'RECEIVED' ? 'success' : status === 'SENT' ? 'info' : 'neutral'}>{statusLabels[status]}</Badge>; }
const back = <Link to="/inventory/transfers" className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700"><ArrowLeft className="h-4 w-4" />Transfers / التحويلات</Link>;

export function StockTransfersPage() {
  const [page, setPage] = useState(1);
  const scope = useStockBranch();
  const query = useQuery({ queryKey: [...transferKey, 'list', page], queryFn: () => branchStockApi.list(page) });
  return <div className="space-y-5">
    <Link to="/inventory" className="text-sm font-semibold text-brand-700">Inventory / المخزون</Link>
    <PageHeader title={{ en: 'Branch transfers', ar: 'تحويلات الفروع' }} icon={<ArrowRightLeft />} description="Follow goods from the sending branch to the receiving branch. / تابع البضاعة من الفرع المرسل إلى الفرع المستلم." actions={scope.canWrite ? <Link className={buttonClasses()} to="/inventory/transfers/new"><Plus className="h-4 w-4" />New transfer / تحويل جديد</Link> : <Button disabled>New transfer / تحويل جديد</Button>} />
    <StockScopeNote />
    {query.isLoading && <Card role="status">Loading transfers… / جارٍ تحميل التحويلات…</Card>}
    {query.isError && <><StockError error={query.error} /><Button variant="secondary" onClick={() => query.refetch()}>Retry / إعادة المحاولة</Button></>}
    {query.data && <Card variant="flush">
      {!query.data.items.length && <p className="p-8 text-center text-sm text-slate-500">No transfers for this branch yet. / لا توجد تحويلات لهذا الفرع بعد.</p>}
      <div className="divide-y divide-slate-100">{query.data.items.map(row => <Link key={row.id} to={`/inventory/transfers/${row.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50 focus-visible:outline-brand-500"><div className="min-w-0"><strong className="text-brand-700" dir="ltr">{row.number}</strong><p className="mt-1 text-sm"><span className="inline-block">From / من: <bdi>{row.fromBranch.name}</bdi></span><span className="mx-2">·</span><span className="inline-block">To / إلى: <bdi>{row.toBranch.name}</bdi></span></p><p className="mt-1 text-xs text-slate-500">{row.items.reduce((sum, line) => sum + line.quantity, 0)} units / وحدة · {new Date(row.createdAt).toLocaleDateString('en-GB')}</p></div><TransferStatus status={row.status} /></Link>)}</div>
      <Pagination currentPage={page} totalPages={query.data.pagination.totalPages || 1} onPageChange={setPage} />
    </Card>}
  </div>;
}

export function NewStockTransferPage() {
  const scope = useStockBranch();
  // Remount the form when the source changes so quantities from the previous
  // branch can never be submitted under the newly selected source.
  return <div className="mx-auto max-w-4xl space-y-5">{back}<PageHeader title={{ en: 'New branch transfer', ar: 'تحويل جديد بين الفروع' }} icon={<ArrowRightLeft />} /><StockScopeNote />{scope.canWrite && scope.branchId && <TransferForm key={scope.branchId} branchId={scope.branchId} branchName={scope.selectedBranch?.name ?? ''} />}</div>;
}
function TransferForm({ branchId, branchName }: { branchId: string; branchName: string }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const branches = useQuery({ queryKey: [...transferKey, 'branches'], queryFn: branchStockApi.branches });
  const [to, setTo] = useState('');
  const [notes, setNotes] = useState('');
  // A stock exception's "Transfer stock" button opens this form with its product chosen.
  const [searchParams] = useSearchParams();
  const prefillId = searchParams.get('product') ?? '';
  const prefill = useProduct(prefillId);
  const [items, setItems] = useState<Array<{ key: number; productId: string; quantity: string; available: number }>>([{ key: 1, productId: prefillId, quantity: '1', available: 0 }]);
  useEffect(() => {
    const product = prefill.data;
    if (!prefillId || !product) return;
    setItems(rows => rows.map(row => row.productId === prefillId && row.available === 0 ? { ...row, productId: product.trackStock ? product.id : '', available: product.trackStock ? product.stockQuantity : 0 } : row));
  }, [prefillId, prefill.data]);
  const nextKey = useRef(2);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const mutation = useMutation({ mutationFn: branchStockApi.create, onSuccess: async row => { await client.invalidateQueries({ queryKey: transferKey }); navigate(`/inventory/transfers/${row.id}`); } });
  const update = (key: number, patch: Partial<typeof items[number]>) => setItems(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));
  const valid = to && items.length > 0 && items.every(row => row.productId && /^\d+$/.test(row.quantity) && Number(row.quantity) > 0 && Number(row.quantity) <= Math.min(row.available, 100000)) && new Set(items.map(row => row.productId)).size === items.length;
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); if (!valid) return;
    const input = { fromBranchId: branchId, toBranchId: to, notes: notes.trim(), items: items.map(row => ({ productId: row.productId, quantity: Number(row.quantity) })) };
    const signature = JSON.stringify(input);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('transfer') };
    mutation.mutate({ ...input, idempotencyKey: request.current.key });
  };
  if (branches.isLoading) return <Card role="status">Loading branches… / جارٍ تحميل الفروع…</Card>;
  if (branches.isError) return <><StockError error={branches.error} /><Button onClick={() => branches.refetch()}>Retry / إعادة المحاولة</Button></>;
  if (!branches.data?.sources.some(row => row.id === branchId)) return <Card role="alert">No access to send from this branch. / لا صلاحية للإرسال من هذا الفرع.</Card>;
  const destinations = branches.data.destinations.filter(row => row.id !== branchId);
  if (!destinations.length) return <Card>A transfer needs another active branch. / يحتاج التحويل إلى فرع نشط آخر.</Card>;
  return <Card><form onSubmit={submit} className="space-y-5">
    <p className="text-sm">From / من: <bdi className="font-semibold">{branchName}</bdi></p>
    <FormField required label="To branch / إلى الفرع">{field => <Select {...field} required value={to} onChange={e => setTo(e.target.value)}><option value="">Choose destination / اختر الوجهة</option>{destinations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select>}</FormField>
    {items.map((row, index) => <fieldset key={row.key} className="space-y-3 rounded-lg border border-slate-200 p-4"><legend className="px-2 text-sm font-semibold">Product / المنتج {index + 1}</legend>
      <ProductPicker selectedProductId={row.productId || null} onSelect={product => update(row.key, { productId: product?.trackStock ? product.id : '', available: product?.trackStock ? product.stockQuantity : 0 })} disabledProductIds={new Set(items.filter(other => other.key !== row.key).map(other => other.productId))} renderResolvedProduct={product => product && !product.trackStock ? <p role="alert" className="text-sm text-amber-800">Choose a product with stock tracking. / اختر منتجًا يتتبع المخزون.</p> : null} />
      <div className="flex items-end gap-3"><FormField label="Units to send / الكمية المرسلة" required hint={`Available in source / المتوفر بالمرسل: ${row.available}`} className="min-w-0 flex-1">{field => <Input {...field} type="number" min={1} max={Math.min(row.available, 100000)} step={1} required value={row.quantity} onChange={e => update(row.key, { quantity: e.target.value })} />}</FormField><Button variant="ghost" disabled={items.length === 1} aria-label={`Remove product ${index + 1} / حذف المنتج`} onClick={() => setItems(rows => rows.filter(other => other.key !== row.key))} icon={<Trash2 />} /></div>
    </fieldset>)}
    <Button variant="secondary" disabled={items.length >= 100} icon={<Plus />} onClick={() => setItems(rows => [...rows, { key: nextKey.current++, productId: '', quantity: '1', available: 0 }])}>Add product / إضافة منتج</Button>
    <FormField label="Notes (optional) / ملاحظات (اختياري)">{field => <Textarea {...field} dir="auto" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} />}</FormField>
    <p className="text-sm text-slate-500">Saving a draft does not move goods. Send it when the goods leave. / حفظ المسودة لا يحرك المخزون. أرسلها عند خروج البضاعة.</p>
    {mutation.isError && <StockError error={mutation.error} />}
    <Button type="submit" disabled={!valid} isLoading={mutation.isPending}>Save draft / حفظ المسودة</Button>
  </form></Card>;
}

export function StockTransferDetailPage() {
  const { transferId = '' } = useParams();
  const scope = useStockBranch();
  const query = useQuery({ queryKey: [...transferKey, 'detail', transferId], queryFn: () => branchStockApi.get(transferId) });
  return <div className="mx-auto max-w-5xl space-y-5">{back}
    {query.isLoading && <Card role="status">Loading transfer… / جارٍ تحميل التحويل…</Card>}
    {query.isError && <><StockError error={query.error} /><Button variant="secondary" onClick={() => query.refetch()}>Retry / إعادة المحاولة</Button></>}
    {query.data && <TransferDocument key={`${query.data.id}-${query.data.status}-${scope.branchId}`} document={query.data} />}
  </div>;
}
function TransferDocument({ document: row }: { document: StockTransfer }) {
  const scope = useStockBranch();
  const { user } = useAuth();
  const client = useQueryClient();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [shortReason, setShortReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const availability = useMutation({
    mutationFn: () => Promise.all(row.items.map(async line => {
      const product = await productsApi.get(line.productId);
      const branch = product.stock?.branches.find(branch => branch.branchId === row.fromBranchId);
      const available = product.trackStock && product.isActive ? branch?.quantity ?? 0 : 0;
      return { ...line, available };
    })),
  });
  const confirmSend = availability.data?.every(line => line.available >= line.quantity);
  const [cancelling, setCancelling] = useState(false);
  const mutation = useMutation({ mutationFn: (action: 'send' | 'receive' | 'cancel') => action === 'send' ? branchStockApi.send(row.id) : action === 'cancel' ? branchStockApi.cancel(row.id, cancelReason.trim()) : branchStockApi.receive(row.id, { items: row.items.map(line => ({ lineId: line.id, receivedQuantity: Number(counts[line.id]), shortQuantity: line.quantity - Number(counts[line.id]) })), shortReason: shortReason.trim() }), onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['inventory'] }), client.invalidateQueries({ queryKey: ['products'] })]); } });
  const source = scope.canWrite && scope.branchId === row.fromBranchId;
  const destination = scope.canWrite && scope.branchId === row.toBranchId;
  const validCounts = row.items.every(line => /^\d+$/.test(counts[line.id] ?? '') && Number(counts[line.id]) <= line.quantity);
  const hasShort = validCounts && row.items.some(line => Number(counts[line.id]) < line.quantity);
  const receiveAllowed = validCounts && (!hasShort || user?.role === 'ADMIN' && Boolean(shortReason.trim()));
  const history = [ ['Created / أُنشئ', row.createdAt, row.createdBy], ['Sent / أُرسل', row.sentAt, row.sentBy], ['Received / استُلم', row.receivedAt, row.receivedBy], ['Cancelled / أُلغي', row.cancelledAt, row.cancelledBy] ] as const;
  return <>
    <PageHeader title={<bdi dir="ltr">{row.number}</bdi>} icon={<ArrowRightLeft />} actions={<TransferStatus status={row.status} />} description={<span className="inline-flex flex-wrap gap-x-3 gap-y-1"><span>From / من: <bdi>{row.fromBranch.name}</bdi></span><span>To / إلى: <bdi>{row.toBranch.name}</bdi></span></span>} />
    <StockScopeNote />
    {row.status === 'SENT' && <p className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">These goods are in transit and cannot be sold. Count every unit at the destination. / البضاعة بالطريق ولا يمكن بيعها. عدّ كل الوحدات عند الوجهة.</p>}
    {row.status === 'RECEIVED' && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">Received transfers stay as recorded. To return goods, create a new transfer back. / التحويل المستلم محفوظ كما سُجل. لإرجاع البضاعة أنشئ تحويلًا جديدًا بالاتجاه المعاكس.</p>}
    <Card variant="flush"><div className="overflow-x-auto"><table className="w-full text-start text-sm"><caption className="sr-only">Transfer products and quantities / منتجات وكميات التحويل</caption><thead className="bg-slate-50 text-slate-600"><tr>{['Product / المنتج', 'Sent / مرسل', 'Received / مستلم', 'Short / ناقص'].map(label => <th key={label} scope="col" className="px-4 py-3 text-start font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{row.items.map(line => <tr key={line.id}><th scope="row" className="px-4 py-4 text-start font-normal"><bdi className="font-semibold">{line.product.name}</bdi><p className="mt-1 text-xs text-slate-500" dir="ltr">{displayModel(line.product)}</p></th><td className="px-4 py-4 tabular-nums">{line.quantity}</td><td className="px-4 py-4 tabular-nums">{row.status === 'SENT' && destination ? <Input aria-label={`Received / المستلم: ${line.product.name}`} type="number" className="min-w-20 max-w-28" min={0} max={line.quantity} step={1} value={counts[line.id] ?? ''} onChange={e => setCounts(values => ({ ...values, [line.id]: e.target.value }))} /> : line.receivedQuantity ?? '—'}</td><td className="px-4 py-4 tabular-nums">{row.status === 'SENT' && destination && /^\d+$/.test(counts[line.id] ?? '') ? line.quantity - Number(counts[line.id]) : line.shortQuantity ?? '—'}</td></tr>)}</tbody></table></div></Card>
    {row.notes && <Card dense><p className="text-xs text-slate-500">Notes / ملاحظات</p><p className="mt-1 whitespace-pre-wrap" dir="auto">{row.notes}</p></Card>}
    {row.status === 'DRAFT' && source && <Card dense className="space-y-3"><p className="text-sm">Sending removes these quantities from the source and puts them in transit. / الإرسال يُخرج هذه الكميات من الفرع ويضعها بالطريق.</p>{availability.isError && <StockError error={availability.error} />}
      {availability.data?.map(line => <p key={line.id} className={line.available < line.quantity ? 'text-red-700' : 'text-slate-700'}>
        {line.product.name} · {line.available} available / {line.quantity} requested
      </p>)}
      {!confirmSend ? <Button isLoading={availability.isPending} onClick={() => availability.mutate()}>Send goods / إرسال البضاعة</Button> : <div className="flex flex-wrap gap-2"><Button isLoading={mutation.isPending} onClick={() => mutation.mutate('send', { onError: () => availability.reset() })}>Confirm goods have left / تأكيد خروج البضاعة</Button><Button variant="secondary" onClick={() => availability.reset()}>Keep draft / إبقاء المسودة</Button></div>}</Card>}
    {row.status === 'SENT' && destination && <Card className="space-y-4"><h2 className="font-semibold">Receive goods / استلام البضاعة</h2><p className="text-sm text-slate-500">Enter the quantity actually received for every product above. The remainder is recorded as short. / أدخل الكمية المستلمة فعليًا لكل منتج أعلاه. يسجل الباقي كناقص.</p>{hasShort && <><p className="text-sm text-amber-900">Short goods need an administrator and a reason. / البضاعة الناقصة تحتاج مسؤولًا وسببًا.</p><FormField label="Reason for shortage / سبب النقص" required>{field => <Textarea {...field} dir="auto" maxLength={1000} required value={shortReason} onChange={e => setShortReason(e.target.value)} />}</FormField></>}<Button disabled={!receiveAllowed} isLoading={mutation.isPending} onClick={() => mutation.mutate('receive')}>Confirm receipt / تأكيد الاستلام</Button></Card>}
    {scope.canWrite && (row.status === 'DRAFT' && source || row.status === 'SENT' && user?.role === 'ADMIN') && <Card dense className="space-y-3">{!cancelling ? <Button variant="ghost" onClick={() => setCancelling(true)}>Cancel transfer / إلغاء التحويل</Button> : <><p className="text-sm">{row.status === 'SENT' ? 'Confirm all goods are back at the source. Cancellation returns them to source stock. / تأكد من عودة كل البضاعة إلى الفرع المرسل. الإلغاء يعيدها لمخزونه.' : 'Cancel this draft without moving stock. / إلغاء المسودة دون تحريك المخزون.'}</p><FormField label="Cancellation reason / سبب الإلغاء" required>{field => <Textarea {...field} dir="auto" maxLength={1000} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />}</FormField><Button variant="danger" disabled={!cancelReason.trim()} isLoading={mutation.isPending} onClick={() => mutation.mutate('cancel')}>Confirm cancellation / تأكيد الإلغاء</Button></>}</Card>}
    {(row.status === 'DRAFT' && !source || row.status === 'SENT' && !destination && !source) && <p className="text-sm text-slate-600">Choose the sending branch to send or cancel, or the receiving branch to receive. / اختر الفرع المرسل للإرسال أو الإلغاء، أو الفرع المستلم للاستلام.</p>}
    {mutation.isError && <StockError error={mutation.error} />}
    <Card dense><h2 className="mb-3 font-semibold">Document history / سجل المستند</h2><ol className="space-y-3 text-sm">{history.filter(([, at]) => at).map(([label, at, by]) => <li key={label} className="flex flex-wrap justify-between gap-2"><span>{label} · <bdi>{by?.fullName ?? 'System / النظام'}</bdi></span><time className="text-slate-500">{new Date(at!).toLocaleString('en-GB')}</time></li>)}</ol>{row.shortReason && <p className="mt-4 whitespace-pre-wrap text-amber-900" dir="auto">Shortage / النقص: {row.shortReason}</p>}{row.cancelReason && <p className="mt-4 whitespace-pre-wrap" dir="auto">Cancellation / الإلغاء: {row.cancelReason}</p>}</Card>
  </>;
}
