import { displayModel } from '../../../../shared/product-model';
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRightLeft, Ban, Check, Eye, FileSpreadsheet, PackageCheck, Plus, Send, Trash2, X } from 'lucide-react';
import {
  Badge, Button, Card, DetailHeader, FactGroup, FormField, FormSection, IconButton, Input, Modal, PageHeader, Pagination, Select, Table, titleColumn,
  TablePanel, TableToolbar, Textarea, buttonClasses, downloadCsv, fetchAllRows, formatDisplayDate, toCsv, useListQuery,
  type Column, type ExportColumn,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { branchStockApi, type StockTransfer, type TransferLine, type TransferListFilters } from '../../features/inventory/api/branch-stock.api';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { unitsText } from '../../features/inventory/utils/units';
import { productsApi } from '../../features/products/api/products.api';
import { ProductPicker } from '../../features/products/components/ProductPicker';
import { useProduct } from '../../features/products/hooks/useProducts';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';
import { PlaceError, PlaceField, knownPlaces, noPlaceHolds, usePlaces } from '../../features/inventory/warehouses/places';
import { invalidateStockQueries, warehousesApi } from '../../features/inventory/warehouses/warehouses.api';

const transferKey = ['inventory', 'transfers'] as const;
const listPath = '/inventory/transfers';
const statusLabels = { DRAFT: 'Draft', SENT: 'In transit', RECEIVED: 'Received', CANCELLED: 'Cancelled' };
const statusTones = { DRAFT: 'neutral', SENT: 'info', RECEIVED: 'success', CANCELLED: 'danger' } as const;
function TransferStatus({ status }: { status: StockTransfer['status'] }) { return <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>; }

const sentUnits = (row: StockTransfer) => row.items.reduce((sum, line) => sum + line.quantity, 0);
/** Blank until the destination has counted. */
const counted = (row: StockTransfer, key: 'receivedQuantity' | 'shortQuantity') => row.status === 'RECEIVED' ? row.items.reduce((sum, line) => sum + (line[key] ?? 0), 0) : null;
const date = (value: string | null) => value ? formatDisplayDate(value) : '';

export const transferExportColumns: ExportColumn<StockTransfer>[] = [
  { header: 'Number', value: (row) => row.number, text: true },
  { header: 'From', value: (row) => row.fromBranch.name },
  { header: 'To', value: (row) => row.toBranch.name },
  { header: 'Status', value: (row) => statusLabels[row.status] },
  { header: 'Products', value: (row) => row.items.map((line) => `${line.product.name} × ${line.quantity}`).join('; ') },
  { header: 'Units sent', value: sentUnits },
  { header: 'Units received', value: (row) => counted(row, 'receivedQuantity') },
  { header: 'Units short', value: (row) => counted(row, 'shortQuantity') },
  { header: 'Created', value: (row) => date(row.createdAt) },
  { header: 'Sent', value: (row) => date(row.sentAt) },
  { header: 'Received', value: (row) => date(row.receivedAt) },
  { header: 'Cancelled', value: (row) => date(row.cancelledAt) },
];

export function StockTransfersPage() {
  const scope = useStockBranch();
  const { user } = useAuth();
  const navigate = useNavigate();
  const list = useListQuery({ listKey: 'stock-transfers', userId: user?.id, scope: { branch: scope.selection?.kind === 'all' ? 'all' : scope.branchId } });
  const { page, pageSize, dateFrom, dateTo } = list.query;
  const status = list.query.filters.status as StockTransfer['status'] | undefined;
  const filters: TransferListFilters = { ...(status ? { status } : {}), ...(dateFrom ? { dateFrom } : {}), ...(dateTo ? { dateTo } : {}) };
  const query = useQuery({ queryKey: [...transferKey, 'list', user?.id, scope.branchId, page, pageSize, filters], queryFn: () => branchStockApi.list(page, pageSize, filters) });
  // Only a real total may move the page: while loading there is none.
  list.clampPage(query.data?.pagination.totalPages);
  const rows = query.data?.items ?? [];
  const open = (row: StockTransfer) => navigate(`${listPath}/${row.id}`);

  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      const all = await fetchAllRows(async (next, size) => {
        const result = await branchStockApi.list(next, size, filters);
        return { items: result.items, totalPages: result.pagination.totalPages };
      });
      const period = dateFrom || dateTo ? `${dateFrom || 'start'} to ${dateTo || 'today'}` : undefined;
      downloadCsv(`stock-transfers-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(transferExportColumns, all, { period }));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };

  const columns: Column<StockTransfer>[] = [
    { header: 'Number', accessor: (row) => <Link to={`${listPath}/${row.id}`} onClick={(event) => event.stopPropagation()} className="whitespace-nowrap font-semibold text-brand-700 hover:underline" dir="ltr">{row.number}</Link> },
    titleColumn({ header: 'Product', wrap: 'min-w-[9rem]', text: (row) => row.items[0]?.product.name, name: (row) => <bdi className="font-semibold text-slate-900">{row.items[0]?.product.name}</bdi>, note: (row) => row.items.length > 1 && <span className="block text-xs text-slate-500"><bdi>+{row.items.length - 1} more</bdi></span> }),
    { header: 'From', accessor: (row) => <bdi>{row.fromBranch.name}</bdi> },
    { header: 'To', accessor: (row) => <bdi>{row.toBranch.name}</bdi> },
    { header: 'Units', align: 'end', accessor: (row) => <span className="font-semibold">{sentUnits(row)}</span> },
    { header: 'Created', accessor: (row) => <bdi className="whitespace-nowrap">{date(row.createdAt)}</bdi> },
    { header: 'Status', accessor: (row) => <TransferStatus status={row.status} /> },
  ];
  const chips = [['', 'All'], ...Object.entries(statusLabels)];

  return <div className="space-y-5">
    <PageHeader title="Branch transfers" icon={<ArrowRightLeft />} description="Follow goods from the sending branch to the receiving branch."
      actions={<>
        <Link to="/inventory" className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />Inventory</Link>
        {!scope.canWrite && <Button disabled icon={<Plus />}>New transfer</Button>}
      </>}
      print
      exports={rows.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined}
      addNew={scope.canWrite ? { label: 'New transfer', to: `${listPath}/new` } : undefined}
    />
    <StockScopeNote />
    <TablePanel
      toolbar={<div className="space-y-3">
        <TableToolbar dateRange={{ from: dateFrom, to: dateTo, onChange: (from, to) => list.update({ dateFrom: from, dateTo: to }) }} onRefresh={() => { void query.refetch(); }} />
        <div className="no-print flex flex-wrap gap-2" role="group" aria-label="Status">{chips.map(([value, label]) => <button key={value} type="button" aria-pressed={(status ?? '') === value} onClick={() => list.update({ filters: value ? { status: value } : {} })} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${(status ?? '') === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600'}`}>{label}</button>)}</div>
      </div>}
      footer={query.data && rows.length ? <Pagination currentPage={page} totalPages={query.data.pagination.totalPages || 1} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
    >
      {query.isLoading && <p role="status" className="p-6 text-slate-500">Loading transfers…</p>}
      {query.isError && <div className="space-y-2"><StockError error={query.error} /><Button variant="secondary" onClick={() => query.refetch()}>Retry</Button></div>}
      {query.data && <Table
        framed={false}
        data={rows}
        columns={columns}
        keyExtractor={(row) => row.id}
        onRowClick={open}
        rowActions={(row) => [{ label: 'Open transfer', icon: Eye, onSelect: () => open(row) }]}
        rowActionsLabel={(row) => `Actions for ${row.number}`}
        emptyState={<p className="p-8 text-center text-sm text-slate-500">{Object.keys(filters).length ? 'No transfers match these filters.' : 'No transfers for this branch yet.'}</p>}
      />}
    </TablePanel>
  </div>;
}

export function NewStockTransferPage() {
  const scope = useStockBranch();
  // Remount the form when the source changes so quantities from the previous
  // branch can never be submitted under the newly selected source.
  return <div className="mx-auto max-w-4xl space-y-5">
    <DetailHeader backTo={listPath} backLabel="Transfers" title="New branch transfer" />
    <StockScopeNote />
    {scope.canWrite && scope.branchId && <TransferForm key={scope.branchId} branchId={scope.branchId} branchName={scope.selectedBranch?.name ?? ''} />}
  </div>;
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
    // A remembered answer may carry another branch's count, so the newest one always wins.
    setItems(rows => rows.map(row => row.productId === prefillId ? { ...row, productId: product.trackStock ? product.id : '', available: product.trackStock ? product.stockQuantity : 0 } : row));
  }, [prefillId, prefill.data]);
  const nextKey = useRef(2);
  const request = useRef<{ signature: string; key: string } | null>(null);
  // Holds from the first press until the request ends: the button's own disabled state arrives a tick too late.
  const saving = useRef(false);
  const mutation = useMutation({ mutationFn: branchStockApi.create, onSettled: () => { saving.current = false; }, onSuccess: async row => { await client.invalidateQueries({ queryKey: transferKey }); navigate(`${listPath}/${row.id}`); } });
  const update = (key: number, patch: Partial<typeof items[number]>) => setItems(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));
  const valid = to && items.length > 0 && items.every(row => row.productId && /^\d+$/.test(row.quantity) && Number(row.quantity) > 0 && Number(row.quantity) <= Math.min(row.available, 100000)) && new Set(items.map(row => row.productId)).size === items.length;
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); if (!valid || saving.current) return;
    saving.current = true;
    const input = { fromBranchId: branchId, toBranchId: to, notes: notes.trim(), items: items.map(row => ({ productId: row.productId, quantity: Number(row.quantity) })) };
    const signature = JSON.stringify(input);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('transfer') };
    mutation.mutate({ ...input, idempotencyKey: request.current.key });
  };
  if (branches.isLoading) return <Card role="status">Loading branches…</Card>;
  if (branches.isError) return <><StockError error={branches.error} /><Button onClick={() => branches.refetch()}>Retry</Button></>;
  if (!branches.data?.sources.some(row => row.id === branchId)) return <Card role="alert">No access to send from this branch.</Card>;
  const destinations = branches.data.destinations.filter(row => row.id !== branchId);
  if (!destinations.length) return <Card>A transfer needs another active branch.</Card>;
  const destination = destinations.find(row => row.id === to);
  const units = items.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
  return <Card><form onSubmit={submit} className="space-y-6"
    // Enter ends a product search (scanners send it too); it must not save the draft.
    onKeyDown={event => { if (event.key === 'Enter' && (event.target as HTMLInputElement).type === 'search') event.preventDefault(); }}>
    <FormSection title="Transfer details">
      <FormField label="From branch" hint="Change it with the branch switcher at the top.">{field => <Input {...field} readOnly dir="auto" value={branchName} className="bg-slate-50" />}</FormField>
      <FormField required label="To branch">{field => <Select {...field} required value={to} onChange={e => setTo(e.target.value)}><option value="">Choose destination</option>{destinations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select>}</FormField>
      <FormField label="Notes (optional)" wide>{field => <Textarea {...field} dir="auto" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} />}</FormField>
    </FormSection>
    <section aria-label="Products" className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-900">Products</h2>
      {items.map((row, index) => <fieldset key={row.key} className="min-w-0 rounded-lg border border-slate-200 p-4"><legend className="px-2 text-sm font-semibold">Product {index + 1}</legend>
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="min-w-0"><ProductPicker english hideResultsUntilSearch selectedProductId={row.productId || null} onSelect={product => update(row.key, { productId: product?.trackStock ? product.id : '', available: product?.trackStock ? product.stockQuantity : 0 })} disabledProductIds={new Set(items.filter(other => other.key !== row.key).map(other => other.productId))} renderResolvedProduct={product => product && !product.trackStock ? <p role="alert" className="text-sm text-amber-800">Choose a product with stock tracking.</p> : null} /></div>
          <div className="flex items-start gap-2">
            <FormField label="Units to send" required hint={`Available in source: ${row.available}`} className="min-w-0 flex-1">{field => <Input {...field} type="number" min={1} max={Math.min(row.available, 100000)} step={1} required value={row.quantity} onChange={e => update(row.key, { quantity: e.target.value })} />}</FormField>
            <IconButton label={`Remove product ${index + 1}`} variant="ghost" className="mt-6" disabled={items.length === 1} icon={<Trash2 />} onClick={() => setItems(rows => rows.filter(other => other.key !== row.key))} />
          </div>
        </div>
      </fieldset>)}
      <Button variant="secondary" disabled={items.length >= 100} icon={<Plus />} onClick={() => setItems(rows => [...rows, { key: nextKey.current++, productId: '', quantity: '1', available: 0 }])}>Add product</Button>
    </section>
    {mutation.isError && <StockError error={mutation.error} />}
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
      <div className="min-w-0 text-sm">
        {destination && <p className="font-semibold text-slate-900"><bdi>{`${unitsText(units)} from ${branchName} to ${destination.name}`}</bdi></p>}
        <p className="text-slate-500">Saving a draft does not move goods. Send it when the goods leave.</p>
      </div>
      <div className="ms-auto flex flex-wrap gap-2">
        <Link to={listPath} className={buttonClasses('secondary')}><X className="h-4 w-4" aria-hidden="true" />Cancel</Link>
        <Button type="submit" icon={<Check />} disabled={!valid} isLoading={mutation.isPending}>Save draft</Button>
      </div>
    </div>
  </form></Card>;
}

export function StockTransferDetailPage() {
  const { transferId = '' } = useParams();
  const scope = useStockBranch();
  const query = useQuery({ queryKey: [...transferKey, 'detail', transferId], queryFn: () => branchStockApi.get(transferId) });
  return <div className="mx-auto max-w-5xl space-y-5">
    {!query.data && <DetailHeader backTo={listPath} backLabel="Transfers" title="Transfer" />}
    {query.isLoading && <Card role="status">Loading transfer…</Card>}
    {query.isError && <><StockError error={query.error} /><Button variant="secondary" onClick={() => query.refetch()}>Retry</Button></>}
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
      const places = (await warehousesApi.productPlaces(line.productId, row.fromBranchId)).branches.find(item => item.branchId === row.fromBranchId);
      return { ...line, available, places: knownPlaces(places) };
    })),
  });
  const confirmSend = Boolean(availability.data?.every(line => line.available >= line.quantity));
  const [sendFrom, setSendFrom] = useState<Record<string, string>>({});
  const [receiveInto, setReceiveInto] = useState<Record<string, string>>({});
  // Nothing is taken from a warehouse, or short on the floor, without the person choosing.
  const heldAt = (line: NonNullable<typeof availability.data>[number]) => line.places.has ? line.places.held(sendFrom[line.id]) ?? line.available : line.available;
  const placesReady = Boolean(availability.data?.every(line => !line.places.gone(sendFrom[line.id]) && heldAt(line) >= line.quantity));
  const [cancelling, setCancelling] = useState(false);
  // One press, one request: a second press lands before the button can disable itself.
  const acting = useRef(false);
  const receivingPlaces = usePlaces(row.toBranchId, row.status === 'SENT' && scope.canWrite && scope.branchId === row.toBranchId);
  const send = () => {
    const places = row.items.filter(line => sendFrom[line.id]).map(line => ({ lineId: line.id, warehouseId: sendFrom[line.id] }));
    return places.length ? branchStockApi.send(row.id, places) : branchStockApi.send(row.id);
  };
  const mutation = useMutation({ mutationFn: (action: 'send' | 'receive' | 'cancel') => action === 'send' ? send() : action === 'cancel' ? branchStockApi.cancel(row.id, cancelReason.trim()) : branchStockApi.receive(row.id, { items: row.items.map(line => ({ lineId: line.id, receivedQuantity: Number(counts[line.id]), shortQuantity: line.quantity - Number(counts[line.id]), ...(receiveInto[line.id] && { warehouseId: receiveInto[line.id] }) })), shortReason: shortReason.trim() }), onSettled: () => { acting.current = false; }, onError: (_error, action) => { if (action === 'send') availability.reset(); }, onSuccess: async () => { await invalidateStockQueries(client); } });
  const act = (action: 'send' | 'receive' | 'cancel') => {
    if (acting.current) return;
    acting.current = true;
    mutation.mutate(action);
  };
  const source = scope.canWrite && scope.branchId === row.fromBranchId;
  const destination = scope.canWrite && scope.branchId === row.toBranchId;
  const receiving = row.status === 'SENT' && destination;
  const validCounts = row.items.every(line => /^\d+$/.test(counts[line.id] ?? '') && Number(counts[line.id]) <= line.quantity);
  const hasShort = validCounts && row.items.some(line => Number(counts[line.id]) < line.quantity);
  const intoKnown = !receivingPlaces.blocked && row.items.every(line => !receivingPlaces.gone(receiveInto[line.id]));
  const receiveAllowed = validCounts && intoKnown && (!hasShort || user?.role === 'ADMIN' && Boolean(shortReason.trim()));
  const canCancel = scope.canWrite && (row.status === 'DRAFT' && source || row.status === 'SENT' && user?.role === 'ADMIN');
  const history = [ ['Created', row.createdAt, row.createdBy], ['Sent', row.sentAt, row.sentBy], ['Received', row.receivedAt, row.receivedBy], ['Cancelled', row.cancelledAt, row.cancelledBy] ] as const;
  const columns: Column<TransferLine>[] = [
    titleColumn({ header: 'Product', wrap: 'min-w-[9rem]', text: line => line.product.name, name: line => <bdi className="font-semibold text-slate-900">{line.product.name}</bdi>, note: line => <>
      <span className="block text-xs text-slate-500" dir="ltr">{displayModel(line.product)}</span>
      {line.outMovement?.warehouse && <span className="block text-xs text-slate-500">Sent from <bdi>{line.outMovement.warehouse.name}</bdi></span>}
      {line.inMovement?.warehouse && <span className="block text-xs text-slate-500">Received into <bdi>{line.inMovement.warehouse.name}</bdi></span>}
    </> }),
    { header: 'SKU', accessor: line => line.product.sku, code: true },
    { header: 'Sent', align: 'end', accessor: line => line.quantity },
    { header: 'Received', align: 'end', accessor: line => receiving ? <Input aria-label={`Received: ${line.product.name}`} type="number" className="ms-auto min-w-20 max-w-28" min={0} max={line.quantity} step={1} value={counts[line.id] ?? ''} onChange={e => setCounts(values => ({ ...values, [line.id]: e.target.value }))} /> : line.receivedQuantity ?? '—' },
    { header: 'Short', align: 'end', accessor: line => receiving && /^\d+$/.test(counts[line.id] ?? '') ? line.quantity - Number(counts[line.id]) : line.shortQuantity ?? '—' },
    ...(receiving && (receivingPlaces.has || Object.values(receiveInto).some(Boolean)) ? [{ header: 'Into', accessor: (line: TransferLine) => <PlaceField compact ariaLabel={`Into: ${line.product.name}`} className="min-w-36" places={receivingPlaces} value={receiveInto[line.id] ?? ''} onChange={(next) => setReceiveInto(values => ({ ...values, [line.id]: next }))} /> }] : []),
  ];
  return <>
    <DetailHeader backTo={listPath} backLabel="Transfers" title={<bdi dir="ltr">{row.number}</bdi>} status={<TransferStatus status={row.status} />} print
      actions={canCancel ? <Button variant="secondary" icon={<Ban />} onClick={() => { mutation.reset(); setCancelling(true); }}>Cancel transfer</Button> : undefined}
      subtitle={<span className="inline-flex flex-wrap gap-x-3 gap-y-1"><span>From: <bdi>{row.fromBranch.name}</bdi></span><span>To: <bdi>{row.toBranch.name}</bdi></span></span>} />
    <StockScopeNote />
    {row.status === 'SENT' && <p className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">These goods are in transit and cannot be sold. Count every unit at the destination.</p>}
    {row.status === 'RECEIVED' && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">Received transfers stay as recorded. To return goods, create a new transfer back.</p>}
    <FactGroup title="Transfer" facts={[
      { label: 'From', value: <bdi>{row.fromBranch.name}</bdi> },
      { label: 'To', value: <bdi>{row.toBranch.name}</bdi> },
      { label: 'Created', value: <bdi>{date(row.createdAt)}</bdi> },
      { label: 'Units sent', value: sentUnits(row) },
      ...(row.notes ? [{ label: 'Notes', value: <p className="whitespace-pre-wrap" dir="auto">{row.notes}</p> }] : []),
    ]} />
    <TablePanel toolbar={<h2 className="font-bold text-slate-900">Products</h2>}>
      <Table framed={false} data={row.items} columns={columns} keyExtractor={line => line.id} />
    </TablePanel>
    {row.status === 'DRAFT' && source && <Card dense className="no-print space-y-3"><p className="text-sm">Sending removes these quantities from the source and puts them in transit.</p>{availability.isError && <StockError error={availability.error} />}
      {!confirmSend && availability.data?.map(line => <p key={line.id} className={line.available < line.quantity ? 'text-red-700' : 'text-slate-700'}>
        {line.product.name} · {line.available} available / {line.quantity} requested
      </p>)}
      <Button icon={<Send />} isLoading={availability.isPending} onClick={() => { mutation.reset(); availability.mutate(); }}>Send goods</Button></Card>}
    {receiving && <Card className="no-print space-y-4"><h2 className="font-semibold">Receive goods</h2><p className="text-sm text-slate-500">Enter the quantity actually received for every product above. The remainder is recorded as short.</p><PlaceError places={receivingPlaces} />{hasShort && <><p className="text-sm text-amber-900">Short goods need an administrator and a reason.</p><FormField label="Reason for shortage" required>{field => <Textarea {...field} dir="auto" maxLength={1000} required value={shortReason} onChange={e => setShortReason(e.target.value)} />}</FormField></>}<Button icon={<PackageCheck />} disabled={!receiveAllowed} isLoading={mutation.isPending && mutation.variables === 'receive'} onClick={() => act('receive')}>Confirm receipt</Button></Card>}
    {(row.status === 'DRAFT' && !source || row.status === 'SENT' && !destination && !source) && <p className="text-sm text-slate-600">Choose the sending branch to send or cancel, or the receiving branch to receive.</p>}
    {mutation.isError && mutation.variables !== 'cancel' && <StockError error={mutation.error} />}
    <Card dense><h2 className="mb-3 font-semibold">Receipt history</h2><ol className="space-y-3 border-s border-slate-300 ps-4 text-sm">{history.filter(([, at]) => at).map(([label, at, by]) => <li key={label} className="flex flex-wrap justify-between gap-2"><span>{label} · <bdi>{by?.fullName ?? 'System'}</bdi></span><time dateTime={at!} className="text-slate-500">{new Date(at!).toLocaleString('en-GB')}</time></li>)}</ol>{row.shortReason && <p className="mt-4 whitespace-pre-wrap text-amber-900" dir="auto">Shortage: {row.shortReason}</p>}{row.cancelReason && <p className="mt-4 whitespace-pre-wrap" dir="auto">Cancellation: {row.cancelReason}</p>}</Card>

    <Modal isOpen={row.status === 'DRAFT' && source && confirmSend} onClose={() => { if (!acting.current) availability.reset(); }} title="Send goods" description={`${row.fromBranch.name} to ${row.toBranch.name}`}
      footer={<><Button variant="secondary" disabled={mutation.isPending} onClick={() => availability.reset()}>Keep draft</Button><Button icon={<Send />} isLoading={mutation.isPending} disabled={!placesReady} onClick={() => act('send')}>Confirm goods have left</Button></>}>
      <ul className="space-y-3 text-sm">{availability.data?.map(line => <li key={line.id} className="space-y-1">
        <p><bdi className="font-semibold">{line.product.name}</bdi> · {line.available} available / {line.quantity} requested</p>
        <PlaceField compact ariaLabel={`Take from: ${line.product.name}`} places={line.places} value={sendFrom[line.id] ?? ''} onChange={(next) => setSendFrom(values => ({ ...values, [line.id]: next }))} />
        {line.places.has && heldAt(line) < line.quantity && <p role="alert" className="text-red-700">{line.places.name(sendFrom[line.id])} holds {heldAt(line)}. {noPlaceHolds(line.places, line.quantity) ? `No single place holds ${line.quantity}. Keep the draft, bring the stock together with Move stock on the Warehouses page, then send.` : `Choose a place that holds ${line.quantity}.`}</p>}
      </li>)}</ul>
    </Modal>
    <Modal isOpen={cancelling && canCancel} onClose={() => { if (!acting.current) setCancelling(false); }} title="Cancel transfer" description={row.number}
      footer={<><Button variant="secondary" disabled={mutation.isPending} onClick={() => setCancelling(false)}>Keep transfer</Button><Button variant="danger" icon={<Ban />} disabled={!cancelReason.trim()} isLoading={mutation.isPending} onClick={() => act('cancel')}>Confirm cancellation</Button></>}>
      <div className="space-y-3">
        <p className="text-sm">{row.status === 'SENT' ? 'Confirm all goods are back at the source. Cancellation returns them to source stock.' : 'Cancel this draft without moving stock.'}</p>
        <FormField label="Cancellation reason" required>{field => <Textarea {...field} dir="auto" maxLength={1000} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />}</FormField>
        {mutation.isError && mutation.variables === 'cancel' && <StockError error={mutation.error} />}
      </div>
    </Modal>
  </>;
}
