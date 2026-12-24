import type { SalesOrderPrefill } from '../../features/sales-orders/components/CreateSalesOrderDialog';
import { useEffect, useRef } from 'react';
import { AlertCircle, Plus, ShoppingCart } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, PageHeader, Pagination, SkeletonTable, TablePanel } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { SalesOrderDateNavigator } from '../../features/sales-orders/components/SalesOrderDateNavigator';
import { SalesOrderFilters } from '../../features/sales-orders/components/SalesOrderFilters';
import { SalesOrderSummaryCards } from '../../features/sales-orders/components/SalesOrderSummaryCards';
import { SalesOrdersTable } from '../../features/sales-orders/components/SalesOrdersTable';
import { useSalesOrders, useSalesOrderSummary } from '../../features/sales-orders/hooks/useSalesOrders';
import type { SalesOrderFilters as FilterValues } from '../../features/sales-orders/types/sales-orders.types';
import {
  isAtLatest,
  periodCardLabels,
  resolveRange,
  stepRange,
  todayString,
  type SalesDateMode,
} from '../../features/sales-orders/utils/sales-order-dates';
import { useCreateGuard } from '../../features/branches/scope/branch-ui';

const MODES: SalesDateMode[] = ['day', 'month', 'all'];

export function SalesOrdersPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedPrefill = salesOrderPrefillFromNavigation(params, location.state);
  const requestedPrefillProductId = requestedPrefill?.productId ?? null;
  // M10: a new sale is a full page now, replacing the old step-by-step dialog.
  const openNewSale = (productId?: string | null) => navigate(productId ? `/sales-orders/new?productId=${encodeURIComponent(productId)}` : '/sales-orders/new');
  const wantsNewSale = params.get('action') === 'add' || Boolean(requestedPrefillProductId);
  useEffect(() => {
    if (!wantsNewSale) return;
    navigate(requestedPrefillProductId ? `/sales-orders/new?productId=${encodeURIComponent(requestedPrefillProductId)}` : '/sales-orders/new', { replace: true, state: null });
  }, [navigate, requestedPrefillProductId, wantsNewSale]);

  // Opens on today, because that is the day the shop is working in.
  const modeParam = params.get('mode');
  const mode: SalesDateMode = MODES.includes(modeParam as SalesDateMode) ? (modeParam as SalesDateMode) : 'day';
  const range = resolveRange(mode, params.get('date') || todayString());
  const period = periodCardLabels(range);

  const filters: FilterValues = {
    search: params.get('search') || undefined,
    customerId: params.get('customerId') || undefined,
    salesChannel: params.get('salesChannel') ? [params.get('salesChannel') as never] : undefined,
    paymentStatus: params.get('paymentStatus') ? [params.get('paymentStatus') as never] : undefined,
    fulfillmentStatus: params.get('fulfillmentStatus') ? [params.get('fulfillmentStatus') as never] : undefined,
    awaitingStockDeduction: params.get('awaitingStockDeduction') === 'true' || undefined,
    dateFrom: range.dateFrom, dateTo: range.dateTo,
    page: Number(params.get('page') || 1), pageSize: 25, sort: 'createdDesc',
  };
  const orders = useSalesOrders(filters);
  const customerName = filters.customerId ? orders.data?.items[0]?.customer?.name : undefined;
  // Same range as the list, so the cards and the table can never disagree.
  const summary = useSalesOrderSummary({ dateFrom: range.dateFrom, dateTo: range.dateTo });

  const update = (key: keyof FilterValues, value: string) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); if (key !== 'page') next.delete('page'); setParams(next, { replace: key === 'search' }); };
  const setParam = (key: 'date' | 'mode', value: string) => { const next = new URLSearchParams(params); next.set(key, value); next.delete('page'); setParams(next); };
  const reset = () => setParams({});

  // ← and → step through days or months, the way the page reads, unless something else is using them.
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (target?.closest?.('[role="menu"], [role="tablist"], [role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const forward = page.current?.closest('[dir="rtl"]') ? 'ArrowLeft' : 'ArrowRight';
      const direction = event.key === forward ? 1 : -1;
      if (range.mode === 'all' || (direction === 1 && isAtLatest(range))) return;
      setParam('date', stepRange(range, direction));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const createGuard = useCreateGuard();
  return <div ref={page} className="space-y-5">
    <PageHeader title={{ en: 'Sales Orders', ar: 'طلبات البيع' }} description="Record shop and phone sales with fulfillment and ledger integration." icon={<ShoppingCart />} print actions={<Button icon={<Plus />} disabled={createGuard.blocked} title={createGuard.reason} onClick={() => openNewSale()}>Add Order / إضافة طلب</Button>} />
    <SalesOrderDateNavigator range={range} onAnchorChange={(anchor) => setParam('date', anchor)} onModeChange={(value) => setParam('mode', value)} />
    {/* The cards count every customer, so they would not match one customer's orders. */}
    {!filters.customerId && <SalesOrderSummaryCards data={summary.data} loading={summary.isLoading} period={period} />}
    {filters.customerId && <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm text-slate-800"><span>Showing one customer's orders / عرض طلبات زبون واحد{customerName && <>: <bdi className="font-semibold">{customerName}</bdi></>}</span><Button size="sm" variant="ghost" onClick={() => update('customerId', '')}>Clear / مسح</Button></div>}
    {filters.awaitingStockDeduction && <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><span>Showing orders awaiting stock deduction / عرض الطلبات التي تنتظر إخراج المخزون</span><Button size="sm" variant="ghost" onClick={() => update('awaitingStockDeduction', '')}>Clear / مسح</Button></div>}
    {orders.isError && orders.data && <RefreshFailed onRetry={() => orders.refetch()} />}
    <TablePanel
      toolbar={<SalesOrderFilters filters={filters} onChange={update} onReset={reset} onRefresh={() => { orders.refetch(); summary.refetch(); }} busy={orders.isFetching} />}
      footer={orders.data?.items.length ? <Pagination currentPage={filters.page ?? 1} totalPages={orders.data.pagination.totalPages} onPageChange={(next) => update('page', String(next))} /> : undefined}
    >
      {orders.isLoading ? <SkeletonTable rows={6} columns={7} />
        : orders.isError && !orders.data ? <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"><AlertCircle className="h-4 w-4" />Unable to load sales orders. <Button variant="link" onClick={() => orders.refetch()}>Retry</Button></div>
        : orders.data?.items.length ? <SalesOrdersTable orders={orders.data.items} />
        : <EmptyState title="No sales orders / لا توجد طلبات بيع" description={range.mode === 'all' ? 'Create the first order or adjust the filters.' : 'Nothing recorded here. Step back a day, or switch to All.'} action={<Button icon={<Plus />} onClick={() => openNewSale()}>Add Order / إضافة طلب</Button>} />}
    </TablePanel>
  </div>;
}

export function salesOrderPrefillFromRouteState(state: unknown): SalesOrderPrefill | null {
  if (!state || typeof state !== 'object') return null;
  const productId = (state as { prefillOrderProductId?: unknown }).prefillOrderProductId;
  return typeof productId === 'string' && productId.trim() ? { productId } : null;
}

export function salesOrderPrefillFromSearchParams(params: Pick<URLSearchParams, 'get'>): SalesOrderPrefill | null {
  const productId = params.get('productId');
  return productId?.trim() ? { productId } : null;
}

export function salesOrderPrefillFromNavigation(params: Pick<URLSearchParams, 'get'>, state: unknown): SalesOrderPrefill | null {
  return salesOrderPrefillFromSearchParams(params) ?? salesOrderPrefillFromRouteState(state);
}

export function stripSalesOrderProductPrefill(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('productId');
  const next = params.toString();
  return next ? `?${next}` : '';
}
