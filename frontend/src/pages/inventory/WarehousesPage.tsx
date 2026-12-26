import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Eye, Pencil, Plus, Warehouse } from 'lucide-react';
import {
  Badge, Button, Card, DetailHeader, FactGroup, PageHeader, Pagination, Table, TablePanel, TableToolbar, Tabs,
  buttonClasses, formatDisplayDate, titleColumn, DEFAULT_PAGE_SIZE, type Column,
} from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useAuth } from '../../hooks/useAuth';
import { RecordBranchLine, useShowBranchColumn } from '../../features/branches/scope/branch-ui';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { MoveStockDialog } from '../../features/inventory/warehouses/MoveStockDialog';
import { WarehouseDialog } from '../../features/inventory/warehouses/WarehouseDialog';
import {
  warehouseKeys, warehousesApi, type WarehouseMoveRow, type WarehouseProduct, type WarehouseRow,
} from '../../features/inventory/warehouses/warehouses.api';
import { isRecordGone } from '../../lib/record-gone';

const listPath = '/inventory/warehouses';
const useWarehouseList = () => useQuery({ queryKey: warehouseKeys.list(), queryFn: () => warehousesApi.list() });
const percent = (value: number | null) => value === null ? '—' : `${value}%`;
function Status({ active }: { active: boolean }) { return <Badge tone={active ? 'info' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge>; }
/** Over capacity is allowed; it is only pointed out. */
function Utilization({ row }: { row: WarehouseRow }) {
  return <span className={`tabular-nums ${(row.utilization ?? 0) > 100 ? 'font-semibold text-amber-700' : ''}`}>{percent(row.utilization)}</span>;
}

/** The address holds the list's choices, so a copied or reopened link shows the same rows. */
function useUrlState() {
  const [params, setParams] = useSearchParams();
  const set = (patch: Record<string, string>) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [name, value] of Object.entries(patch)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    return next;
  }, { replace: true });
  const number = (name: string, fallback: number) => Math.max(1, Math.floor(Number(params.get(name)) || fallback));
  return { get: (name: string) => params.get(name) ?? '', number, set };
}

export function WarehousesPage() {
  const { user } = useAuth();
  const admin = user?.role === 'ADMIN';
  const scope = useStockBranch();
  const showBranch = useShowBranchColumn();
  const navigate = useNavigate();
  const url = useUrlState();
  const query = useWarehouseList();
  const [editing, setEditing] = useState<WarehouseRow | 'new' | null>(null);
  const [moving, setMoving] = useState<{ branchId: string; from?: string } | null>(null);
  const search = url.get('q'), status = url.get('status'), size = url.number('size', DEFAULT_PAGE_SIZE);
  const wanted = search.trim().toLocaleLowerCase();
  const matches = (query.data ?? []).filter((row) => (!status || (status === 'active') === row.isActive)
    && (!wanted || [row.name, row.contact, row.phone, row.branchName].some((value) => value?.toLocaleLowerCase().includes(wanted))));
  const totalPages = Math.max(1, Math.ceil(matches.length / size));
  const page = query.data ? Math.min(url.number('page', 1), totalPages) : 1;
  const open = (row: WarehouseRow) => navigate(`${listPath}/${row.id}`);

  const columns: Column<WarehouseRow>[] = [
    titleColumn({
      header: 'Name', wrap: 'min-w-[9rem]', text: (row) => row.name,
      name: (row) => <Link to={`${listPath}/${row.id}`} onClick={(event) => event.stopPropagation()} className="font-semibold text-brand-700 hover:underline"><bdi>{row.name}</bdi></Link>,
    }),
    ...(showBranch ? [{ header: 'Branch', accessor: (row: WarehouseRow) => <bdi>{row.branchName}</bdi> }] : []),
    { header: 'Contact', accessor: (row) => <bdi>{row.contact ?? '—'}</bdi> },
    { header: 'Phone', accessor: (row) => <bdi dir="ltr" className="whitespace-nowrap">{row.phone ?? '—'}</bdi> },
    { header: 'Created', accessor: (row) => <bdi className="whitespace-nowrap">{formatDisplayDate(row.createdAt)}</bdi> },
    { header: 'Capacity', align: 'end', accessor: (row) => row.capacity ?? '—' },
    { header: 'Used', align: 'end', accessor: (row) => <span className="font-semibold">{row.used}</span> },
    { header: 'Utilization', align: 'end', accessor: (row) => <Utilization row={row} /> },
    { header: 'Status', accessor: (row) => <Status active={row.isActive} /> },
  ];

  return <div className="space-y-5">
    <PageHeader title="Warehouses" icon={<Warehouse />} description="Storage places inside a branch. Their stock is part of the branch total."
      actions={<>
        <Link to="/inventory" className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />Inventory</Link>
        <Button variant="secondary" icon={<ArrowRightLeft />} disabled={!scope.canWrite || !query.data?.some((row) => row.isActive && row.branchId === scope.branchId)}
          onClick={() => setMoving({ branchId: scope.branchId! })}>Move stock</Button>
        {admin && !scope.canWrite && <Button disabled icon={<Plus />}>Add warehouse</Button>}
      </>}
      addNew={admin && scope.canWrite ? { label: 'Add warehouse', onClick: () => setEditing('new') } : undefined}
    />
    {!scope.canWrite && <p role="status" className="text-sm text-slate-600">Choose one branch at the top to {admin ? 'add a warehouse or ' : ''}move stock.</p>}
    {query.isError && !query.data && <div className="space-y-2"><StockError error={query.error} /><Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button></div>}
    {query.isError && query.data && <RefreshFailed onRetry={() => void query.refetch()} />}
    <TablePanel
      toolbar={<div className="space-y-3">
        <TableToolbar search={{ value: search, onChange: (value) => url.set({ q: value, page: '' }), label: 'Search warehouses', placeholder: 'Name, contact or phone' }} onRefresh={() => { void query.refetch(); }} />
        <div className="no-print flex flex-wrap gap-2" role="group" aria-label="Status">{[['', 'All'], ['active', 'Active'], ['inactive', 'Inactive']].map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => url.set({ status: value, page: '' })} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${status === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600'}`}>{label}</button>)}</div>
      </div>}
      footer={matches.length ? <Pagination currentPage={page} totalPages={totalPages} onPageChange={(next) => url.set({ page: String(next) })} pageSize={size} onPageSizeChange={(next) => url.set({ size: String(next), page: '' })} /> : undefined}
    >
      {query.isLoading && <p role="status" className="p-6 text-slate-500">Loading warehouses…</p>}
      {query.data && <Table framed={false} data={matches.slice((page - 1) * size, page * size)} columns={columns} keyExtractor={(row) => row.id} onRowClick={open}
        rowActions={(row) => [
          { label: 'Open warehouse', icon: Eye, onSelect: () => open(row) },
          ...(row.isActive ? [{ label: 'Move stock out', icon: ArrowRightLeft, onSelect: () => setMoving({ branchId: row.branchId, from: row.id }) }] : []),
          ...(admin ? [{ label: 'Edit', icon: Pencil, onSelect: () => setEditing(row) }] : []),
        ]}
        rowActionsLabel={(row) => `Actions for ${row.name}`}
        emptyState={<p className="p-8 text-center text-sm text-slate-500">{query.data.length ? 'No warehouses match.' : 'No warehouses yet. A branch without one keeps all its stock on the shop floor.'}</p>}
      />}
    </TablePanel>
    {editing && <WarehouseDialog warehouse={editing === 'new' ? undefined : editing} branchName={scope.selectedBranch?.name} onClose={() => setEditing(null)} />}
    {moving && <MoveStockDialog branchId={moving.branchId} fromWarehouseId={moving.from} onClose={() => setMoving(null)} />}
  </div>;
}

export function WarehouseDetailPage() {
  const { warehouseId = '' } = useParams();
  const query = useWarehouseList();
  const warehouse = query.data?.find((row) => row.id === warehouseId);
  if (warehouse) return <WarehouseDocument key={warehouse.id} warehouse={warehouse} refreshFailed={query.isError ? () => void query.refetch() : undefined} />;
  return <div className="space-y-5">
    <DetailHeader backTo={listPath} backLabel="Warehouses" title="Warehouse" />
    {query.isLoading && <Card role="status">Loading warehouse…</Card>}
    {query.isError && !isRecordGone(query.error) && <><StockError error={query.error} /><Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button></>}
    {(query.data || (query.isError && isRecordGone(query.error))) && <Card role="alert">This warehouse was not found. It may belong to another branch: choose it at the top of the screen.</Card>}
  </div>;
}

function WarehouseDocument({ warehouse, refreshFailed }: { warehouse: WarehouseRow; refreshFailed?: () => void }) {
  const { user } = useAuth();
  const url = useUrlState();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<{ product?: { id: string; name: string } } | null>(null);
  return <div className="space-y-5">
    <DetailHeader backTo={listPath} backLabel="Warehouses" title={<bdi>{warehouse.name}</bdi>} status={<Status active={warehouse.isActive} />}
      actions={<>
        {warehouse.isActive && <Button variant="secondary" icon={<ArrowRightLeft />} onClick={() => setMoving({})}>Move stock</Button>}
        {user?.role === 'ADMIN' && <Button variant="secondary" icon={<Pencil />} onClick={() => setEditing(true)}>Edit</Button>}
      </>} />
    <RecordBranchLine branchId={warehouse.branchId} />
    <StockScopeNote />
    {refreshFailed && <RefreshFailed onRetry={refreshFailed} />}
    <FactGroup title="Warehouse" facts={[
      { label: 'Contact', value: <bdi>{warehouse.contact ?? '—'}</bdi> },
      { label: 'Phone', value: <bdi dir="ltr">{warehouse.phone ?? '—'}</bdi> },
      { label: 'Created', value: <bdi>{formatDisplayDate(warehouse.createdAt)}</bdi> },
      { label: 'Capacity', value: warehouse.capacity ?? '—' },
      { label: 'Used', value: warehouse.used },
      { label: 'Utilization', value: <Utilization row={warehouse} /> },
    ]} />
    <Tabs label="Warehouse details" value={url.get('tab') || 'products'} onChange={(tab) => url.set({ tab: tab === 'products' ? '' : tab, page: '' })} tabs={[
      { id: 'products', label: 'Products', content: <WarehouseProducts warehouse={warehouse} onMove={(product) => setMoving({ product })} /> },
      { id: 'moves', label: 'Move history', content: <WarehouseMoves warehouse={warehouse} /> },
    ]} />
    {editing && <WarehouseDialog warehouse={warehouse} onClose={() => setEditing(false)} />}
    {moving && <MoveStockDialog branchId={warehouse.branchId} fromWarehouseId={warehouse.id} product={moving.product} onClose={() => setMoving(null)} />}
  </div>;
}

/** A page past the end, after stock left or a search narrowed, moves back. */
function useClampedPage(page: number, total: number | undefined, size: number, set: (patch: Record<string, string>) => void) {
  const last = total === undefined ? undefined : Math.max(1, Math.ceil(total / size));
  useEffect(() => { if (last !== undefined && page > last) set({ page: String(last) }); }, [page, last]); // eslint-disable-line react-hooks/exhaustive-deps
  return last ?? 1;
}

function WarehouseProducts({ warehouse, onMove }: { warehouse: WarehouseRow; onMove: (product: { id: string; name: string }) => void }) {
  const url = useUrlState();
  const search = url.get('q'), page = url.number('page', 1), size = url.number('size', DEFAULT_PAGE_SIZE);
  const params = { ...(search.trim() ? { search: search.trim() } : {}), page, pageSize: size };
  const query = useQuery({ queryKey: warehouseKeys.products(warehouse.id, params), queryFn: () => warehousesApi.products(warehouse.id, params), placeholderData: (previous) => previous });
  const totalPages = useClampedPage(page, query.data?.total, size, url.set);
  const columns: Column<WarehouseProduct>[] = [
    titleColumn({ header: 'Product', wrap: 'min-w-[10rem]', text: (row) => row.name, name: (row) => <bdi className="font-semibold text-slate-900">{row.name}</bdi>, note: (row) => <span className="block text-xs text-slate-500" dir="ltr">{row.model}</span> }),
    { header: 'SKU', accessor: 'sku', code: true },
    { header: 'Here', align: 'end', accessor: (row) => <span className="font-bold">{row.quantity}</span> },
    { header: 'Branch total', align: 'end', accessor: (row) => row.branchTotal },
  ];
  return <TablePanel
    toolbar={<TableToolbar search={{ value: search, onChange: (value) => url.set({ q: value, page: '' }), label: 'Search products in this warehouse', placeholder: 'Name, model, SKU or barcode' }} onRefresh={() => { void query.refetch(); }} />}
    footer={query.data?.items.length ? <Pagination currentPage={page} totalPages={totalPages} onPageChange={(next) => url.set({ page: String(next) })} pageSize={size} onPageSizeChange={(next) => url.set({ size: String(next), page: '' })} /> : undefined}
  >
    {query.isLoading && <p role="status" className="p-6 text-slate-500">Loading products…</p>}
    {query.isError && <div className="space-y-2"><StockError error={query.error} /><Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button></div>}
    {query.data && <Table framed={false} data={query.data.items} columns={columns} keyExtractor={(row) => row.productId}
      rowActions={warehouse.isActive ? (row) => [{ label: 'Move stock', icon: ArrowRightLeft, onSelect: () => onMove({ id: row.productId, name: row.name }) }] : undefined}
      rowActionsLabel={(row) => `Actions for ${row.name}`}
      emptyState={<p className="p-8 text-center text-sm text-slate-500">{search ? 'No products match.' : 'This warehouse is empty.'}</p>} />}
  </TablePanel>;
}

function WarehouseMoves({ warehouse }: { warehouse: WarehouseRow }) {
  const url = useUrlState();
  const page = url.number('page', 1), size = url.number('size', DEFAULT_PAGE_SIZE);
  const params = { warehouseId: warehouse.id, page, pageSize: size };
  const query = useQuery({ queryKey: warehouseKeys.moves(params), queryFn: () => warehousesApi.moves(params), placeholderData: (previous) => previous });
  const totalPages = useClampedPage(page, query.data?.total, size, url.set);
  const columns: Column<WarehouseMoveRow>[] = [
    { header: 'Date', accessor: (row) => <time dateTime={row.createdAt} className="whitespace-nowrap">{new Date(row.createdAt).toLocaleString('en-GB')}</time> },
    titleColumn({ header: 'Product', wrap: 'min-w-[9rem]', text: (row) => row.productName, name: (row) => <bdi className="font-semibold text-slate-900">{row.productName}</bdi> }),
    { header: 'From', accessor: (row) => <bdi>{row.from}</bdi> },
    { header: 'To', accessor: (row) => <bdi>{row.to}</bdi> },
    { header: 'Quantity', align: 'end', accessor: (row) => <span className="font-semibold">{row.quantity}</span> },
    { header: 'By', accessor: (row) => <bdi>{row.byName}</bdi> },
  ];
  return <TablePanel footer={query.data?.items.length ? <Pagination currentPage={page} totalPages={totalPages} onPageChange={(next) => url.set({ page: String(next) })} pageSize={size} onPageSizeChange={(next) => url.set({ size: String(next), page: '' })} /> : undefined}>
    {query.isLoading && <p role="status" className="p-6 text-slate-500">Loading moves…</p>}
    {query.isError && <div className="space-y-2"><StockError error={query.error} /><Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button></div>}
    {query.data && <Table framed={false} data={query.data.items} columns={columns} keyExtractor={(row) => row.id}
      emptyState={<p className="p-8 text-center text-sm text-slate-500">Nothing has been moved in or out yet.</p>} />}
  </TablePanel>;
}
