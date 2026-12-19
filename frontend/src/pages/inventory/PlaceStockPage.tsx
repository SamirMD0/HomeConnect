import { displayModel } from '../../../../shared/product-model';
import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Warehouse } from 'lucide-react';
import { Button, Card, FormField, Input, PageHeader, Select, Textarea } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { branchStockApi } from '../../features/inventory/api/branch-stock.api';
import { BranchStockBreakdown, StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';

export function PlaceStockPage() {
  const { user } = useAuth();
  const scope = useStockBranch();
  const client = useQueryClient();
  const [productId, setProductId] = useState('');
  const [kind, setKind] = useState<'place' | 'write-off'>('place');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const products = useQuery({ queryKey: ['inventory', 'unassigned'], queryFn: branchStockApi.unassigned, enabled: user?.role === 'ADMIN' });
  const product = products.data?.find(row => row.id === productId);
  const mutation = useMutation({ mutationFn: branchStockApi.place.bind(null, kind), onSuccess: async () => {
    request.current = null; setQuantity(''); setReason(''); setSaved(true);
    await Promise.all([client.invalidateQueries({ queryKey: ['inventory'] }), client.invalidateQueries({ queryKey: ['products'] })]);
  } });
  const [preview, setPreview] = useState<{ branchId: string; rows: Array<{ productId: string; name: string; quantity: number; checked: boolean }> }>();
  const allKey = useRef('');
  const units = products.data?.reduce((total, row) => total + (row.stock.unassigned ?? 0), 0) ?? 0;
  const placeAll = useMutation({ mutationFn: branchStockApi.placeAll,
    onError: () => products.refetch(),
    onSuccess: async () => {
    setPreview(undefined);
    allKey.current = ''; setProductId(''); setSaved(true);
    await Promise.all([client.invalidateQueries({ queryKey: ['inventory'] }), client.invalidateQueries({ queryKey: ['products'] })]);
  } });
  const selected = preview?.branchId === scope.branchId ? preview?.rows.filter(row => row.checked) ?? [] : [];
  const confirmAll = () => {
    if (!scope.canWrite || !selected.length) return;
    allKey.current ||= createClientIdempotencyKey('place-all');
    setSaved(false);
    placeAll.mutate({ idempotencyKey: allKey.current, items: selected.map(({ productId, quantity }) => ({ productId, quantity })) });
  };
  if (user?.role !== 'ADMIN') return <Card role="alert">Only administrators can place or write off unassigned stock. / توزيع المخزون غير الموزع وشطبه للمسؤولين فقط.</Card>;
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); if (!scope.canWrite || !product) return;
    const signature = JSON.stringify([kind, productId, quantity, reason.trim(), scope.branchId]);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('place') };
    setSaved(false); mutation.mutate({ productId, quantity: Number(quantity), reason: reason.trim(), idempotencyKey: request.current.key });
  };
  return <div className="mx-auto max-w-4xl space-y-5">
    <Link to="/inventory" className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700"><ArrowLeft className="h-4 w-4" />Inventory / المخزون</Link>
    <PageHeader title={{ en: 'Place stock in branches', ar: 'توزيع المخزون على الفروع' }} icon={<Warehouse />} description="Move the old stock into the branch where it is physically kept. The total stays the same. / وزّع المخزون السابق على مكانه الفعلي. الإجمالي يبقى كما هو." />
    <StockScopeNote />
    {products.isLoading && <Card role="status">Loading unassigned stock… / جارٍ تحميل المخزون غير الموزع…</Card>}
    {products.isError && <><StockError error={products.error} /><Button variant="secondary" onClick={() => products.refetch()}>Retry / إعادة المحاولة</Button></>}
    {products.data?.length === 0 && <Card>No unassigned stock remains. / لم يتبق مخزون غير موزع.</Card>}
    {Boolean(products.data?.length) && <Card className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-700"><strong>{products.data?.length}</strong> products ({units} units) are not in any branch. If they are all in one place, put them there in one step. / ضع كل المخزون في الفرع المحدد دفعة واحدة.</p>
      <Button onClick={() => {
        allKey.current = '';
        setPreview({ branchId: scope.branchId!, rows: (products.data ?? []).map(row => ({
          productId: row.id, name: row.name + ' ' + displayModel(row), quantity: row.stock.unassigned ?? 0, checked: true,
        })) });
      }} disabled={!scope.canWrite} isLoading={placeAll.isPending}>Place all in {scope.selectedBranch?.name ?? 'a branch'} / توزيع الكل</Button>
    </Card>}
    {preview && preview.branchId === scope.branchId && <Card>
      <h2 className="font-semibold">Review placement in {scope.selectedBranch?.name}</h2>
      <fieldset disabled={placeAll.isPending} className="my-3 max-h-72 overflow-y-auto divide-y">
        {preview.rows.map(row => <label key={row.productId} className="flex items-center gap-3 py-2">
          <input type="checkbox" checked={row.checked} onChange={() => {
            allKey.current = '';
            setPreview({ ...preview, rows: preview.rows.map(item => item === row ? { ...item, checked: !item.checked } : item) });
          }} />
          <bdi className="flex-1">{row.name}</bdi><strong>{row.quantity} units</strong>
        </label>)}
      </fieldset>
      <Button onClick={confirmAll} disabled={!selected.length} isLoading={placeAll.isPending}>
        Place {selected.reduce((sum, row) => sum + row.quantity, 0)} units across {selected.length} products
      </Button>
      <Button variant="secondary" disabled={placeAll.isPending} onClick={() => setPreview(undefined)}>Cancel</Button>
    </Card>}
    {placeAll.isError && <StockError error={placeAll.error} />}
    {Boolean(products.data?.length) && <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card><form className="space-y-4" onSubmit={submit}>
        <FormField label="Product / المنتج" required>{field => <Select {...field} required value={productId} onChange={e => { setProductId(e.target.value); setSaved(false); }}><option value="">Choose a product / اختر منتجًا</option>{products.data?.map(row => <option key={row.id} value={row.id}>{row.name} · {displayModel(row)} · {row.stock.unassigned}</option>)}</Select>}</FormField>
        <FormField label="Action / الإجراء">{field => <Select {...field} value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="place">Place in selected branch / توزيع على الفرع المحدد</option><option value="write-off">Write off what cannot be found / شطب ما لا يمكن العثور عليه</option></Select>}</FormField>
        <FormField label="Quantity / الكمية" required hint={product ? `Unassigned / غير موزع: ${product.stock.unassigned}` : undefined}>{field => <Input {...field} type="number" min={1} max={Math.min(product?.stock.unassigned ?? 100000, 100000)} step={1} required value={quantity} onChange={e => setQuantity(e.target.value)} />}</FormField>
        <FormField label="Reason / السبب" required>{field => <Textarea {...field} dir="auto" maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)} />}</FormField>
        {kind === 'write-off' && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This removes missing goods from unassigned stock and lowers the on-hand total. / يُنقص هذا البضاعة المفقودة من غير الموزع ومن إجمالي المتوفر.</p>}
        <Button type="submit" variant={kind === 'write-off' ? 'danger' : 'primary'} disabled={!scope.canWrite || !product || !quantity || !reason.trim()} isLoading={mutation.isPending}>{kind === 'place' ? 'Confirm placement / تأكيد التوزيع' : 'Confirm write-off / تأكيد الشطب'}</Button>
      </form></Card>
      {product && <BranchStockBreakdown stock={product.stock} />}
    </div>}
    {mutation.isError && <StockError error={mutation.error} />}
    {saved && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">Stock recorded. Balances are updated. / تم التسجيل وتحديث الأرصدة.</p>}
  </div>;
}
