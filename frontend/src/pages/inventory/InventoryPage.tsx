import { displayModel } from '../../../../shared/product-model';
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, ClipboardCheck, Eye, FileSpreadsheet, History, PackageCheck, PackageSearch, PackageX, ReceiptText, ScanLine, Warehouse } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Card, Button, PageHeader, Pagination, Table, titleColumn, TablePanel, TableToolbar, buttonClasses,
  downloadCsv, fetchAllRows, toCsv, useListQuery, type Column, type ExportColumn,
} from '../../components/ui';
import { ProductStockBadge, stockStatusLabel } from '../../features/products/components/ProductStockBadge';
import { productsApi } from '../../features/products/api/products.api';
import { useProducts } from '../../features/products/hooks/useProducts';
import type { Product, ProductFilters } from '../../features/products/types/product.types';
import { inventoryApi } from '../../features/inventory/api/inventory.api';
import { InventoryProductDrawer } from '../../features/inventory/components/InventoryProductDrawer';
import { movementTypeLabel } from '../../features/inventory/components/MovementHistory';
import { StockHistoryModal } from '../../features/inventory/components/StockHistoryModal';
import { StockMovementTable, movementAuthor, movementBranchName } from '../../features/inventory/components/StockMovementTable';
import { useInventorySummary, usePendingOnboarding, useStockMovements } from '../../features/inventory/hooks/useInventory';
import type { StockMovement } from '../../features/inventory/types/inventory.types';
import { ScanFeedback } from '../../features/scanner/components/ScanFeedback';
import { useScannerEvents } from '../../features/scanner/hooks/useScannerEvents';
import { useScannerLookup } from '../../features/scanner/hooks/useScannerLookup';
import { StockError, StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useAuth } from '../../hooks/useAuth';

export type Filter = 'ALL' | 'NOT_COUNTED' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'TRACKED' | 'UNTRACKED';
const FILTERS: Filter[] = ['ALL', 'NOT_COUNTED', 'LOW_STOCK', 'OUT_OF_STOCK', 'TRACKED', 'UNTRACKED'];

/** Untracked and never-counted products have no quantity to show. */
export const stockLevel = (item: Product): number | null =>
  !item.trackStock || item.stockStatus === 'NOT_COUNTED' ? null : item.stockQuantity;

export function stockExportColumns(branchView: string): ExportColumn<Product>[] {
  return [
    { header: 'Product', value: (item) => item.name },
    { header: 'Model', value: (item) => displayModel(item), text: true },
    { header: 'SKU', value: (item) => item.sku, text: true },
    { header: 'Barcode', value: (item) => item.barcode, text: true },
    { header: 'Branch', value: () => branchView },
    { header: 'Quantity', value: (item) => stockLevel(item) },
    { header: 'Status', value: (item) => stockStatusLabel(item.stockStatus) },
  ];
}

export const movementExportColumns: ExportColumn<StockMovement>[] = [
  { header: 'Date', value: (row) => new Date(row.createdAt).toLocaleString('en-GB') },
  { header: 'Product', value: (row) => row.product?.name },
  { header: 'SKU', value: (row) => row.product?.sku, text: true },
  { header: 'Type', value: (row) => movementTypeLabel(row.movementType) },
  { header: 'Branch', value: movementBranchName },
  { header: 'Before', value: (row) => row.quantityBefore },
  { header: 'Change', value: (row) => row.quantityChange },
  { header: 'After', value: (row) => row.quantityAfter },
  { header: 'Reason', value: (row) => row.reason },
  { header: 'Note', value: (row) => row.note },
  { header: 'By', value: movementAuthor },
];

export const InventoryPage: React.FC = () => {
  const { user } = useAuth();
  const scope = useStockBranch();
  const allBranches = scope.selection?.kind === 'all';
  const branchView = allBranches ? 'All branches' : scope.selectedBranch?.name ?? '';
  const [movementBranch, setMovementBranch] = useState('');
  const [movementPage, setMovementPage] = useState(1);
  useEffect(() => { setMovementBranch(''); setMovementPage(1); }, [scope.branchId]);
  const movements = useStockMovements({ branchId: movementBranch || undefined, page: movementPage, pageSize: 25 });
  const movementPages = movements.data?.pagination?.totalPages;
  if (movementPages !== undefined && movementPage > Math.max(1, movementPages)) setMovementPage(Math.max(1, movementPages));
  const list = useListQuery({ listKey: 'inventory-stock', userId: user?.id, scope: { branch: allBranches ? 'all' : scope.branchId } });
  const { search, page, pageSize } = list.query;
  const filter = (list.query.filters.stock as Filter | undefined) ?? 'ALL';
  const [searchParams] = useSearchParams();
  // A stock exception's "count it" link opens the product's stock here.
  const [selectedProductId, setSelectedProductId] = useState<string | null>(() => searchParams.get('product'));
  const [historyOf, setHistoryOf] = useState<{ id: string; name: string } | null>(null);
  // The sidebar's Stock Adjustment entry: adjustments start by choosing a product.
  const adjusting = searchParams.get('view') === 'adjustment';
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adjusting) searchInput.current?.focus(); }, [adjusting]);
  const summary = useInventorySummary();
  const products = useProducts(inventoryProductFiltersFor(filter, search, page, pageSize));
  const pendingOnboarding = usePendingOnboarding({ page: 1, pageSize: 25 }, scope.canWrite);
  const scanner = useScannerLookup({
    onFound: (result) => setSelectedProductId(result.product?.id ?? null),
    onSearch: (value) => list.update({ search: value }),
  });
  useScannerEvents({ enabled: true, onOpenProduct: setSelectedProductId, canOpenProduct: !selectedProductId });

  const rows = products.data?.items ?? [];
  const pagination = products.data?.pagination;
  const totalItems = pagination?.totalItems ?? rows.length;
  // Only a real total may move the page: while loading there is none.
  list.clampPage(products.isPlaceholderData ? undefined : pagination?.totalPages);
  const cards = [
    { label: 'Tracked products', value: summary.data?.trackedProducts, icon: Warehouse },
    { label: 'Low stock', value: summary.data?.lowStockProducts, icon: AlertTriangle },
    { label: 'Out of stock', value: summary.data?.outOfStockProducts, icon: PackageX },
    { label: 'Movements today', value: summary.data?.movementsToday, icon: PackageSearch },
  ];

  const chooseFilter = (value: Filter) => list.update({ filters: { stock: value } });

  const exporting = useRef(false);
  const exportCsv = async <T,>(name: string, columns: ExportColumn<T>[], load: () => Promise<T[]>) => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      downloadCsv(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(columns, await load()));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };
  const exportStock = () => exportCsv('stock-levels', stockExportColumns(branchView), () => fetchAllRows(async (next, size) => {
    const result = await productsApi.list(inventoryProductFiltersFor(filter, search, next, size));
    return { items: result.items, totalPages: result.pagination.totalPages };
  }));
  const exportMovements = () => exportCsv('stock-movements', movementExportColumns, () => fetchAllRows(async (next, size) => {
    const result = await inventoryApi.movements({ branchId: movementBranch || undefined, page: next, pageSize: size });
    return { items: result.items, totalPages: result.pagination.totalPages };
  }));

  const columns: Column<Product>[] = [
    titleColumn({
      header: 'Product',
      wrap: 'min-w-[12rem]',
      text: (item) => item.name,
      name: (item) => <strong className="user-text block text-slate-900" dir="auto">{item.name}</strong>,
      note: (item) => <span className="font-mono text-xs text-slate-500">{displayModel(item)}{item.barcode ? ` · ${item.barcode}` : ''}</span>,
    }),
    { header: 'SKU', accessor: 'sku', code: true },
    { header: `Quantity · ${branchView}`, align: 'end', accessor: (item) => <span className="text-base font-bold">{stockLevel(item) ?? '-'}</span> },
    { header: 'Status', accessor: (item) => <ProductStockBadge status={item.stockStatus} /> },
  ];

  return <div className="space-y-5">
    <PageHeader
      title="Inventory"
      icon={<Warehouse />}
      description="Every quantity change has a reason and history"
      actions={<>
        {user?.role === 'ADMIN' && <Link to="/inventory/onboarding" className={buttonClasses('secondary')}><ClipboardCheck className="h-4 w-4" aria-hidden="true" />Onboard products{scope.canWrite && <span className="ms-1 rounded-full bg-amber-100 px-1.5 text-amber-800">{pendingOnboarding.data?.pagination.totalItems ?? 0}</span>}</Link>}
        <Link to="/inventory/transfers" className={buttonClasses('secondary')}><ArrowRightLeft className="h-4 w-4" aria-hidden="true" />Branch transfers</Link>
        {user?.role === 'ADMIN' && <Link to="/inventory/place-stock" className={buttonClasses('secondary')}><PackageCheck className="h-4 w-4" aria-hidden="true" />Place stock in branches</Link>}
        <Link to="/inventory/receiving" className={buttonClasses('secondary')}><ReceiptText className="h-4 w-4" aria-hidden="true" />Receiving history</Link>
      </>}
      print
      exports={[
        { label: 'Stock levels CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportStock(); } },
        { label: 'Stock movements CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportMovements(); } },
      ]}
      addNew={{ label: 'Receive Stock', to: '/inventory/receiving/new' }}
    />
    <StockScopeNote />
    {adjusting && <p role="status" className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">Stock adjustment: search or scan a product and open it, then choose Add, Count, Return, Remove, or Damage or loss.</p>}
    {(summary.data?.unassignedUnits ?? 0) > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{summary.data?.unassignedUnits} unassigned units cannot be sold.<Link to="/inventory/place-stock" className={buttonClasses('secondary', 'sm', 'ms-2')}><PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />Place stock</Link></p>}
    {summary.isError && <StockError error={summary.error} />}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(({ label, value, icon: Icon }) => <Card key={label} dense className="flex items-center gap-3">
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-brand-700"><Icon className="h-5 w-5" aria-hidden="true" /></span>
      <div className="min-w-0"><p className="text-xs font-medium text-slate-500">{label}</p><p className="text-2xl font-bold tabular-nums text-slate-900">{summary.isLoading ? '—' : value ?? 0}</p></div>
    </Card>)}</div>

    <TablePanel
      toolbar={<div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-bold text-slate-900">Stock levels</h2><p className="text-sm font-semibold tabular-nums text-slate-600">{`${totalItems} total`}</p></div>
        <TableToolbar
          searchRef={searchInput}
          search={{
            value: search, label: 'Search or scan product', placeholder: 'Name, model, SKU or barcode',
            onChange: (value) => { list.update({ search: value }); scanner.clear(); },
            onSubmit: () => scanner.submit(search),
          }}
          actions={<Button variant="secondary" icon={<ScanLine />} onClick={() => scanner.submit(search)}>Scan</Button>}
          onRefresh={() => { void products.refetch(); }}
        />
        <ScanFeedback result={scanner.result} isLooking={scanner.isLooking} isError={scanner.isError} onOpenProduct={(id) => setSelectedProductId(id)} onManualSearch={scanner.clear} />
        <div className="no-print flex flex-wrap gap-2" role="group" aria-label="Inventory filters">{FILTERS.map((value) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => chooseFilter(value)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${filter === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600'}`}>{filterLabel(value)}</button>)}</div>
      </div>}
      footer={rows.length ? <Pagination currentPage={page} totalPages={pagination?.totalPages ?? 1} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
    >
      {products.isLoading ? <p role="status" className="p-6 text-slate-500">Loading products…</p>
        : products.isError ? <StockError error={products.error} />
          : <Table
            framed={false}
            data={rows}
            columns={columns}
            keyExtractor={(item) => item.id}
            onRowClick={(item) => setSelectedProductId(item.id)}
            rowActions={(item) => [
              { label: 'Open stock', icon: Eye, onSelect: () => setSelectedProductId(item.id) },
              { label: 'Stock history', icon: History, onSelect: () => setHistoryOf({ id: item.id, name: item.name }) },
            ]}
            rowActionsLabel={(item) => `Actions for ${item.name}`}
            emptyState={<p className="p-6 text-center text-sm text-slate-500">No matching products</p>}
          />}
    </TablePanel>

    <TablePanel
      toolbar={<div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-slate-900">Recent stock movements</h2>
        <label className="no-print text-sm text-slate-600">Branch<select value={movementBranch} onChange={(event) => { setMovementBranch(event.target.value); setMovementPage(1); }} className="ms-2 h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"><option value="">Current view</option>{scope.branches?.filter(branch => !scope.branchId || branch.id === scope.branchId).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}{user?.role === 'ADMIN' && allBranches && <option value="unassigned">Unassigned and old history</option>}</select></label>
      </div>}
      footer={<Pagination currentPage={movementPage} totalPages={movementPages ?? 1} onPageChange={setMovementPage} />}
    >
      {movements.isLoading ? <p role="status" className="p-6 text-slate-500">Loading history…</p> : movements.isError ? <StockError error={movements.error} /> : <StockMovementTable movements={movements.data?.items ?? []} />}
    </TablePanel>

    <InventoryProductDrawer productId={selectedProductId} onClose={() => setSelectedProductId(null)} onShowHistory={(name) => selectedProductId && setHistoryOf({ id: selectedProductId, name })} />
    {historyOf && <StockHistoryModal key={historyOf.id} product={historyOf} onClose={() => setHistoryOf(null)} />}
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
