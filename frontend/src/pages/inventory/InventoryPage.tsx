import { displayModel } from '../../../../shared/product-model';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ClipboardCheck, PackagePlus, PackageSearch, PackageX, ScanLine, Search, Warehouse } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pagination } from '../../components/ui/Pagination';
import { ProductStockBadge } from '../../features/products/components/ProductStockBadge';
import { useProducts } from '../../features/products/hooks/useProducts';
import type { ProductFilters } from '../../features/products/types/product.types';
import { InventoryProductDrawer } from '../../features/inventory/components/InventoryProductDrawer';
import { MovementHistory } from '../../features/inventory/components/MovementHistory';
import { useInventorySummary, useLowStockProducts, usePendingOnboarding, useStockMovements } from '../../features/inventory/hooks/useInventory';
import { ScanFeedback } from '../../features/scanner/components/ScanFeedback';
import { useScannerEvents } from '../../features/scanner/hooks/useScannerEvents';
import { useScannerLookup } from '../../features/scanner/hooks/useScannerLookup';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useAuth } from '../../hooks/useAuth';

export type Filter = 'ALL' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'TRACKED' | 'UNTRACKED';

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
  const pageSize = 25;
  const summary = useInventorySummary();
  const lowStock = useLowStockProducts({ search, page, pageSize });
  const products = useProducts(inventoryProductFiltersFor(filter, search, page, pageSize));
  const pendingOnboarding = usePendingOnboarding({ page: 1, pageSize: 25 });
  const scanner = useScannerLookup({
    onFound: (result) => setSelectedProductId(result.product?.id ?? null),
    onSearch: (value) => { setSearch(value); setPage(1); },
  });
  useScannerEvents({ enabled: true, onOpenProduct: setSelectedProductId, canOpenProduct: !selectedProductId });

  const rows = useMemo(() => {
    if (filter === 'LOW_STOCK' || filter === 'OUT_OF_STOCK') {
      return (lowStock.data?.items ?? []).filter((item) => filter === 'LOW_STOCK'
        ? item.stockStatus === 'LOW_STOCK'
        : item.stockStatus === 'OUT_OF_STOCK');
    }
    return products.data?.items ?? [];
  }, [filter, lowStock.data?.items, products.data?.items]);
  const pagination = filter === 'LOW_STOCK' || filter === 'OUT_OF_STOCK'
    ? lowStock.data?.pagination
    : products.data?.pagination;
  const totalItems = pagination?.totalItems ?? rows.length;
  const cards = [
    { label: 'Tracked products / المنتجات المتتبعة', value: summary.data?.trackedProducts, icon: Warehouse },
    { label: 'Low stock / مخزون منخفض', value: summary.data?.lowStockProducts, icon: AlertTriangle },
    { label: 'Out of stock / نفد المخزون', value: summary.data?.outOfStockProducts, icon: PackageX },
    { label: 'Movements today / حركات اليوم', value: summary.data?.movementsToday, icon: PackageSearch },
  ];

  const chooseFilter = (value: Filter) => {
    setFilter(value);
    setPage(1);
  };

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2"><Warehouse className="h-7 w-7 text-brand-700" /><h1 className="text-2xl font-bold">Inventory / المخزون</h1></div><p className="mt-1 text-sm text-slate-500">Every quantity change has a reason and history / لكل تغيير في الكمية سبب وسجل</p></div><div className="flex flex-wrap gap-2">{user?.role === 'ADMIN' && <Link to="/inventory/onboarding" className="inline-flex items-center gap-2 rounded-lg border border-blue-600 px-4 py-2.5 text-sm font-semibold text-blue-700"><ClipboardCheck className="h-4 w-4" />Onboard products / إدراج المنتجات في المخزون</Link>}<Link to="/inventory/receiving" className="rounded-lg border border-brand-600 px-4 py-2.5 text-sm font-semibold text-brand-700">Receiving history / سجل الإدخال</Link><Link to="/inventory/receiving/new" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white"><PackagePlus className="h-4 w-4" />Receive Stock / إدخال إلى المخزون</Link></div></header>
    <StockScopeNote />
    <div className="flex flex-wrap gap-3"><Link to="/inventory/transfers" className="font-semibold text-brand-700 underline">Branch transfers / تحويلات الفروع</Link>{user?.role === 'ADMIN' && <Link to="/inventory/place-stock" className="font-semibold text-brand-700 underline">Place stock in branches / توزيع المخزون على الفروع</Link>}</div>
    {(summary.data?.unassignedUnits ?? 0) > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{summary.data?.unassignedUnits} unassigned units cannot be sold. / وحدات غير موزعة لا يمكن بيعها. <Link to="/inventory/place-stock" className="font-semibold underline">Place stock / توزيع المخزون</Link></p>}
    {summary.isError && <StockError error={summary.error} />}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(({ label, value, icon: Icon }) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><Icon className="h-5 w-5 text-brand-700" /><p className="mt-2 text-2xl font-bold tabular-nums">{summary.isLoading ? '—' : value ?? 0}</p><p className="text-xs text-slate-500">{label}</p></div>)}</div>
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><form onSubmit={(event) => { event.preventDefault(); scanner.submit(search); }} className="flex gap-2"><label className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input aria-label="Search or scan product / ابحث أو امسح المنتج" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); scanner.clear(); }} placeholder="Name, model, SKU or barcode / الاسم أو الرمز أو الباركود" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3" /></label><button className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white"><ScanLine className="h-4 w-4" />Scan / مسح</button></form><ScanFeedback result={scanner.result} isLooking={scanner.isLooking} isError={scanner.isError} onOpenProduct={(id) => setSelectedProductId(id)} onManualSearch={scanner.clear} /></section>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Inventory filters">{(['ALL', 'LOW_STOCK', 'OUT_OF_STOCK', 'TRACKED', 'UNTRACKED'] as Filter[]).map((value) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => chooseFilter(value)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${filter === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600'}`}>{filterLabel(value)}{value === 'UNTRACKED' && <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-800">{pendingOnboarding.data?.pagination.totalItems ?? 0}</span>}</button>)}</div>
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><h2 className="font-bold">Products / المنتجات</h2><p className="text-sm font-semibold tabular-nums text-slate-600">{totalItems} total / الإجمالي</p></div>{products.isLoading || lowStock.isLoading ? <p role="status" className="p-6 text-slate-500">Loading products… / جارٍ تحميل المنتجات…</p> : (filter === 'LOW_STOCK' || filter === 'OUT_OF_STOCK' ? lowStock.isError : products.isError) ? <StockError error={lowStock.error ?? products.error} /> : rows.length ? <div className="divide-y divide-slate-100">{rows.map((item) => <button key={item.id} type="button" onClick={() => setSelectedProductId(item.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"><span className="min-w-0"><strong className="user-text block truncate" dir="auto">{item.name}</strong><span className="font-mono text-xs text-slate-500">{displayModel(item)}{item.barcode ? ` · ${item.barcode}` : ''}</span></span><span className="flex items-center gap-3"><span className="text-xl font-bold tabular-nums">{item.stockQuantity}</span><ProductStockBadge status={item.stockStatus} /></span></button>)}</div> : <p className="p-6 text-center text-sm text-slate-500">No matching products / لا توجد منتجات مطابقة</p>}<Pagination currentPage={page} totalPages={pagination?.totalPages ?? 1} onPageChange={setPage} /></section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="mb-2 font-bold">Recent stock movements / أحدث حركات المخزون</h2><label className="mb-3 block text-sm">Branch / الفرع<select value={movementBranch} onChange={e => setMovementBranch(e.target.value)} className="ms-2 rounded-lg border border-slate-300 px-3 py-2"><option value="">Current view / العرض الحالي</option>{scope.branches?.filter(branch => !scope.branchId || branch.id === scope.branchId).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}{user?.role === 'ADMIN' && scope.selection?.kind === 'all' && <option value="unassigned">Unassigned and old history / غير الموزع والسجل القديم</option>}</select></label>{movements.isLoading ? <p role="status">Loading history… / جارٍ تحميل السجل…</p> : movements.isError ? <StockError error={movements.error} /> : <MovementHistory movements={movements.data?.items ?? []} />}</section>
    <InventoryProductDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} />
  </div>;
};

const filterLabel = (filter: Filter) => ({
  ALL: 'All / الكل', LOW_STOCK: 'Low stock / منخفض', OUT_OF_STOCK: 'Out of stock / نافد', TRACKED: 'Tracked / متتبع', UNTRACKED: 'Untracked / غير متتبع',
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
  trackStock: filter === 'TRACKED' ? true : filter === 'UNTRACKED' ? false : undefined,
});
