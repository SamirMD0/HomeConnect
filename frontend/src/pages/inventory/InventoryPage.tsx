import { displayModel } from '../../../../shared/product-model';
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, ClipboardCheck, PackageCheck, PackagePlus, PackageSearch, PackageX, ScanLine, Search, Warehouse } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pagination } from '../../components/ui/Pagination';
import { buttonClasses } from '../../components/ui';
import { ProductStockBadge } from '../../features/products/components/ProductStockBadge';
import { useProducts } from '../../features/products/hooks/useProducts';
import type { ProductFilters } from '../../features/products/types/product.types';
import { InventoryProductDrawer } from '../../features/inventory/components/InventoryProductDrawer';
import { MovementHistory } from '../../features/inventory/components/MovementHistory';
import { useInventorySummary, usePendingOnboarding, useStockMovements } from '../../features/inventory/hooks/useInventory';
import { ScanFeedback } from '../../features/scanner/components/ScanFeedback';
import { useScannerEvents } from '../../features/scanner/hooks/useScannerEvents';
import { useScannerLookup } from '../../features/scanner/hooks/useScannerLookup';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useAuth } from '../../hooks/useAuth';

export type Filter = 'ALL' | 'NOT_COUNTED' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'TRACKED' | 'UNTRACKED';

export const InventoryPage: React.FC = () => {
  const { user } = useAuth();
  const scope = useStockBranch();
  const [movementBranch, setMovementBranch] = useState('');
  useEffect(() => { setMovementBranch(''); }, [scope.branchId]);
  const movements = useStockMovements({ branchId: movementBranch || undefined, pageSize: 25 });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [searchParams] = useSearchParams();
  // A stock exception's "count it" link opens the product's stock here.
  const [selectedProductId, setSelectedProductId] = useState<string | null>(() => searchParams.get('product'));
  // The sidebar's Stock Adjustment entry: adjustments start by choosing a product.
  const adjusting = searchParams.get('view') === 'adjustment';
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adjusting) searchInput.current?.focus(); }, [adjusting]);
  const pageSize = 25;
  const summary = useInventorySummary();
  const products = useProducts(inventoryProductFiltersFor(filter, search, page, pageSize));
  const pendingOnboarding = usePendingOnboarding({ page: 1, pageSize: 25 }, scope.canWrite);
  const scanner = useScannerLookup({
    onFound: (result) => setSelectedProductId(result.product?.id ?? null),
    onSearch: (value) => { setSearch(value); setPage(1); },
  });
  useScannerEvents({ enabled: true, onOpenProduct: setSelectedProductId, canOpenProduct: !selectedProductId });

  const rows = products.data?.items ?? [];
  const pagination = products.data?.pagination;
  const totalItems = pagination?.totalItems ?? rows.length;
  const cards = [
    { label: 'Tracked products', value: summary.data?.trackedProducts, icon: Warehouse },
    { label: 'Low stock', value: summary.data?.lowStockProducts, icon: AlertTriangle },
    { label: 'Out of stock', value: summary.data?.outOfStockProducts, icon: PackageX },
    { label: 'Movements today', value: summary.data?.movementsToday, icon: PackageSearch },
  ];

  const chooseFilter = (value: Filter) => {
    setFilter(value);
    setPage(1);
  };

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2"><Warehouse className="h-7 w-7 text-brand-700" /><h1 className="text-2xl font-bold">Inventory</h1></div><p className="mt-1 text-sm text-slate-500">Every quantity change has a reason and history</p></div><div className="flex flex-wrap gap-2">{user?.role === 'ADMIN' && <Link to="/inventory/onboarding" className="inline-flex items-center gap-2 rounded-lg border border-blue-600 px-4 py-2.5 text-sm font-semibold text-blue-700"><ClipboardCheck className="h-4 w-4" />Onboard products{scope.canWrite && <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-800">{pendingOnboarding.data?.pagination.totalItems ?? 0}</span>}</Link>}<Link to="/inventory/receiving" className="rounded-lg border border-brand-600 px-4 py-2.5 text-sm font-semibold text-brand-700">Receiving history</Link><Link to="/inventory/receiving/new" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white"><PackagePlus className="h-4 w-4" />Receive Stock</Link></div></header>
    <StockScopeNote />
    {adjusting && <p role="status" className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">Stock adjustment: search or scan a product and open it, then choose Add, Count, Return, Remove, or Damage or loss.</p>}
    <div className="flex flex-wrap gap-2"><Link to="/inventory/transfers" className={buttonClasses('secondary')}><ArrowRightLeft className="h-4 w-4" aria-hidden="true" />Branch transfers</Link>{user?.role === 'ADMIN' && <Link to="/inventory/place-stock" className={buttonClasses('secondary')}><PackageCheck className="h-4 w-4" aria-hidden="true" />Place stock in branches</Link>}</div>
    {(summary.data?.unassignedUnits ?? 0) > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{summary.data?.unassignedUnits} unassigned units cannot be sold.<Link to="/inventory/place-stock" className={buttonClasses('secondary', 'sm', 'ms-2')}><PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />Place stock</Link></p>}
    {summary.isError && <StockError error={summary.error} />}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(({ label, value, icon: Icon }) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><Icon className="h-5 w-5 text-brand-700" /><p className="mt-2 text-2xl font-bold tabular-nums">{summary.isLoading ? '—' : value ?? 0}</p><p className="text-xs text-slate-500">{label}</p></div>)}</div>
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><form onSubmit={(event) => { event.preventDefault(); scanner.submit(search); }} className="flex gap-2"><label className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input ref={searchInput} aria-label="Search or scan product" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); scanner.clear(); }} placeholder="Name, model, SKU or barcode" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3" /></label><button className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white"><ScanLine className="h-4 w-4" />Scan</button></form><ScanFeedback result={scanner.result} isLooking={scanner.isLooking} isError={scanner.isError} onOpenProduct={(id) => setSelectedProductId(id)} onManualSearch={scanner.clear} /></section>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Inventory filters">{(['ALL', 'NOT_COUNTED', 'LOW_STOCK', 'OUT_OF_STOCK', 'TRACKED', 'UNTRACKED'] as Filter[]).map((value) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => chooseFilter(value)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${filter === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600'}`}>{filterLabel(value)}</button>)}</div>
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><h2 className="font-bold">Products</h2><p className="text-sm font-semibold tabular-nums text-slate-600">{totalItems} total</p></div>{products.isLoading ? <p role="status" className="p-6 text-slate-500">Loading products…</p> : products.isError ? <StockError error={products.error} /> : rows.length ? <div className="divide-y divide-slate-100">{rows.map((item) => <button key={item.id} type="button" onClick={() => setSelectedProductId(item.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"><span className="min-w-0"><strong className="user-text block truncate" dir="auto">{item.name}</strong><span className="font-mono text-xs text-slate-500">{displayModel(item)}{item.barcode ? ` · ${item.barcode}` : ''}</span></span><span className="flex items-center gap-3"><span className="text-xl font-bold tabular-nums">{!item.trackStock || item.stockStatus === 'NOT_COUNTED' ? '-' : item.stockQuantity}</span><ProductStockBadge status={item.stockStatus} /></span></button>)}</div> : <p className="p-6 text-center text-sm text-slate-500">No matching products</p>}<Pagination currentPage={page} totalPages={pagination?.totalPages ?? 1} onPageChange={setPage} /></section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="mb-2 font-bold">Recent stock movements</h2><label className="mb-3 block text-sm">Branch<select value={movementBranch} onChange={e => setMovementBranch(e.target.value)} className="ms-2 rounded-lg border border-slate-300 px-3 py-2"><option value="">Current view</option>{scope.branches?.filter(branch => !scope.branchId || branch.id === scope.branchId).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}{user?.role === 'ADMIN' && scope.selection?.kind === 'all' && <option value="unassigned">Unassigned and old history</option>}</select></label>{movements.isLoading ? <p role="status">Loading history…</p> : movements.isError ? <StockError error={movements.error} /> : <MovementHistory movements={movements.data?.items ?? []} />}</section>
    <InventoryProductDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} />
  </div>;
};

const filterLabel = (filter: Filter) => ({
  NOT_COUNTED: 'Not counted', ALL: 'All', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock', TRACKED: 'Tracked', UNTRACKED: 'Untracked',
})[filter];

export const inventoryProductFiltersFor = (
  filter: Filter,
  search: string,
  page: number,
  pageSize: number
): ProductFilters => ({
  search,
  page,
  pageSize,
  sortBy: 'name',
  isActive: true,
  stockStatus: filter === 'NOT_COUNTED' || filter === 'LOW_STOCK' || filter === 'OUT_OF_STOCK' ? filter : undefined,
  trackStock: filter === 'TRACKED' ? true : filter === 'UNTRACKED' ? false : undefined,
});
