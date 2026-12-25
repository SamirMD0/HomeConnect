import { displayModel } from '../../../../shared/product-model';
import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileSpreadsheet, PackageCheck, Warehouse } from 'lucide-react';
import {
  Badge, Button, Card, FormField, FormSection, Input, PageHeader, Pagination, Select, Table, titleColumn, TablePanel, TableToolbar, Textarea,
  buttonClasses, downloadCsv, toCsv, useListQuery, type Column, type ExportColumn,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { branchStockApi, type UnassignedProduct } from '../../features/inventory/api/branch-stock.api';
import { BranchStockBreakdown, StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { PlaceField, usePlaceChoice, usePlaces } from '../../features/inventory/warehouses/places';
import { invalidateStockQueries } from '../../features/inventory/warehouses/warehouses.api';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';

export const unassignedExportColumns: ExportColumn<UnassignedProduct>[] = [
  { header: 'Product', value: (row) => row.name },
  { header: 'Model', value: (row) => displayModel(row), text: true },
  { header: 'SKU', value: (row) => row.sku, text: true },
  { header: 'Unassigned units', value: (row) => row.stock.unassigned },
];

export function unassignedMatches(rows: UnassignedProduct[], search: string): UnassignedProduct[] {
  const wanted = search.trim().toLocaleLowerCase();
  return rows.filter((row) => !wanted || [row.name, displayModel(row), row.sku].some((value) => value?.toLocaleLowerCase().includes(wanted)));
}

export function PlaceStockPage() {
  const { user } = useAuth();
  const scope = useStockBranch();
  const client = useQueryClient();
  const [productId, setProductId] = useState('');
  const [kind, setKind] = useState<'place' | 'write-off'>('place');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);
  const places = usePlaces(scope.branchId, user?.role === 'ADMIN');
  const [place, setPlace] = usePlaceChoice(scope.branchId);
  const placeUnknown = places.blocked || places.gone(place);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const products = useQuery({ queryKey: ['inventory', 'unassigned'], queryFn: branchStockApi.unassigned, enabled: user?.role === 'ADMIN' });
  const product = products.data?.find(row => row.id === productId);
  // Holds from the first press until the request ends: the button's own disabled state arrives a tick too late.
  const saving = useRef(false);
  const release = () => { saving.current = false; };
  const list = useListQuery({ listKey: 'place-stock', userId: user?.id });
  const { search, page, pageSize } = list.query;
  const mutation = useMutation({ mutationFn: branchStockApi.place.bind(null, kind), onSettled: release, onSuccess: async () => {
    request.current = null; setQuantity(''); setReason(''); setSaved(true);
    await invalidateStockQueries(client);
  } });
  const [preview, setPreview] = useState<{ branchId: string; rows: Array<{ productId: string; name: string; quantity: number; checked: boolean }> }>();
  const allKey = useRef('');
  const units = products.data?.reduce((total, row) => total + (row.stock.unassigned ?? 0), 0) ?? 0;
  const placeAll = useMutation({ mutationFn: branchStockApi.placeAll, onSettled: release,
    onError: () => products.refetch(),
    onSuccess: async () => {
    setPreview(undefined);
    allKey.current = ''; setProductId(''); setSaved(true);
    await invalidateStockQueries(client);
  } });
  const selected = preview?.branchId === scope.branchId ? preview?.rows.filter(row => row.checked) ?? [] : [];
  const confirmAll = () => {
    if (!scope.canWrite || !selected.length || placeUnknown || saving.current) return;
    saving.current = true;
    allKey.current ||= createClientIdempotencyKey('place-all');
    setSaved(false);
    placeAll.mutate({ idempotencyKey: allKey.current, ...(place && { warehouseId: place }), items: selected.map(({ productId, quantity }) => ({ productId, quantity })) });
  };
  const matches = unassignedMatches(products.data ?? [], search);
  const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
  list.clampPage(products.data ? totalPages : undefined);
  if (user?.role !== 'ADMIN') return <Card role="alert">Only administrators can place or write off unassigned stock.</Card>;
  const choose = (id: string) => { setProductId(id); setSaved(false); };
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); if (!scope.canWrite || !product || (kind === 'place' && placeUnknown) || saving.current) return;
    const into = kind === 'place' ? place : '';
    saving.current = true;
    const signature = JSON.stringify([kind, productId, quantity, reason.trim(), scope.branchId, into]);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('place') };
    setSaved(false); mutation.mutate({ productId, quantity: Number(quantity), reason: reason.trim(), idempotencyKey: request.current.key, ...(into && { warehouseId: into }) });
  };
  const columns: Column<UnassignedProduct>[] = [
    titleColumn({
      header: 'Product',
      wrap: 'min-w-[10rem]',
      text: (row) => row.name,
      name: (row) => <strong className="user-text block text-slate-900" dir="auto">{row.name}</strong>,
      note: (row) => <>
        <span className="font-mono text-xs text-slate-500">{displayModel(row)}</span>
        {row.id === productId && <Badge tone="brand" className="ms-2">Selected</Badge>}
      </>,
    }),
    { header: 'SKU', accessor: 'sku', code: true },
    { header: 'Unassigned', align: 'end', accessor: (row) => <span className="font-bold">{row.stock.unassigned}</span> },
  ];
  const exportList = () => downloadCsv(`unplaced-stock-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(unassignedExportColumns, matches));

  return <div className="space-y-5">
    <PageHeader
      title="Place stock in branches"
      icon={<Warehouse />}
      description="Move the old stock into the branch where it is physically kept. The total stays the same."
      actions={<Link to="/inventory" className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Inventory</Link>}
      print
      exports={products.data?.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: exportList }] : undefined}
    />
    <StockScopeNote />
    {products.isLoading && <Card role="status">Loading unassigned stock…</Card>}
    {products.isError && <><StockError error={products.error} /><Button variant="secondary" onClick={() => products.refetch()}>Retry</Button></>}
    {products.data?.length === 0 && <Card>No unassigned stock remains.</Card>}
    {Boolean(products.data?.length) && <Card dense className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-700"><strong>{products.data?.length}</strong> products ({units} units) are not in any branch. If they are all in one place, put them there in one step.</p>
      <Button onClick={() => {
        allKey.current = '';
        setPreview({ branchId: scope.branchId!, rows: (products.data ?? []).map(row => ({
          productId: row.id, name: row.name + ' ' + displayModel(row), quantity: row.stock.unassigned ?? 0, checked: true,
        })) });
      }} disabled={!scope.canWrite} isLoading={placeAll.isPending}>Place all in {scope.canWrite ? scope.selectedBranch?.name : 'a branch'}</Button>
    </Card>}
    {preview && preview.branchId === scope.branchId && <Card>
      <h2 className="font-semibold">Review placement in <bdi>{scope.selectedBranch?.name}</bdi></h2>
      <fieldset disabled={placeAll.isPending} className="my-3 max-h-72 overflow-y-auto divide-y">
        {preview.rows.map(row => <label key={row.productId} className="flex items-center gap-3 py-2">
          <input type="checkbox" checked={row.checked} onChange={() => {
            allKey.current = '';
            setPreview({ ...preview, rows: preview.rows.map(item => item === row ? { ...item, checked: !item.checked } : item) });
          }} />
          <bdi className="flex-1">{row.name}</bdi><strong>{row.quantity} units</strong>
        </label>)}
      </fieldset>
      {(places.has || places.failed || places.gone(place)) && <div className="mb-3 max-w-xs"><PlaceField places={places} value={place} onChange={(next) => { allKey.current = ''; setPlace(next); }} label="Place into" disabled={placeAll.isPending} /></div>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={placeAll.isPending} onClick={() => setPreview(undefined)}>Cancel</Button>
        <Button onClick={confirmAll} disabled={!selected.length || placeUnknown} isLoading={placeAll.isPending}>
          Place {selected.reduce((sum, row) => sum + row.quantity, 0)} units across {selected.length} products
        </Button>
      </div>
    </Card>}
    {placeAll.isError && <StockError error={placeAll.error} />}
    {Boolean(products.data?.length) && <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <TablePanel
        toolbar={<TableToolbar
          search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search unplaced stock', placeholder: 'Name, model or SKU' }}
          onRefresh={() => { void products.refetch(); }}
        />}
        footer={matches.length ? <Pagination currentPage={page} totalPages={totalPages} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
      >
        <Table
          framed={false}
          data={matches.slice((page - 1) * pageSize, page * pageSize)}
          columns={columns}
          keyExtractor={(row) => row.id}
          onRowClick={(row) => choose(row.id)}
          rowActions={(row) => [{ label: 'Place or write off', icon: PackageCheck, onSelect: () => choose(row.id) }]}
          rowActionsLabel={(row) => `Actions for ${row.name}`}
          emptyState={<p className="p-6 text-center text-sm text-slate-500">No products match your search.</p>}
        />
      </TablePanel>
      <div className="min-w-0 space-y-5">
        <Card><form className="space-y-4" onSubmit={submit}>
          <FormSection title="Branch allocation">
            <FormField label="Product" required wide>{field => <Select {...field} required value={productId} onChange={e => choose(e.target.value)}><option value="">Choose a product</option>{products.data?.map(row => <option key={row.id} value={row.id}>{row.name} · {displayModel(row)} · {row.stock.unassigned}</option>)}</Select>}</FormField>
            <FormField label="Action" wide>{field => <Select {...field} value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="place">Place in selected branch</option><option value="write-off">Write off what cannot be found</option></Select>}</FormField>
            {kind === 'place' && (places.has || places.failed || places.gone(place)) && <div className="sm:col-span-2"><PlaceField places={places} value={place} onChange={(next) => { allKey.current = ''; setPlace(next); }} label="Place into" /></div>}
            <FormField label="Quantity" required wide hint={product ? `Unassigned: ${product.stock.unassigned}` : undefined}>{field => <Input {...field} type="number" min={1} max={Math.min(product?.stock.unassigned ?? 100000, 100000)} step={1} required value={quantity} onChange={e => setQuantity(e.target.value)} />}</FormField>
            <FormField label="Reason" required wide>{field => <Textarea {...field} dir="auto" maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)} />}</FormField>
          </FormSection>
          {kind === 'write-off' && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This removes missing goods from unassigned stock and lowers the on-hand total.</p>}
          {mutation.isError && <StockError error={mutation.error} />}
          <div className="flex justify-end"><Button type="submit" variant={kind === 'write-off' ? 'danger' : 'primary'} disabled={!scope.canWrite || !product || !quantity || !reason.trim() || (kind === 'place' && placeUnknown)} isLoading={mutation.isPending}>{kind === 'write-off' ? 'Confirm write-off' : scope.canWrite ? `Confirm placement in ${scope.selectedBranch?.name}` : 'Confirm placement'}</Button></div>
        </form></Card>
        {product && <BranchStockBreakdown stock={product.stock} productId={product.id} />}
      </div>
    </div>}
    {saved && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">Stock recorded. Balances are updated.</p>}
  </div>;
}
