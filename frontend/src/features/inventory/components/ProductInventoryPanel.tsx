import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, Ban, History, Minus, PackagePlus, PackageX, RotateCcw, SearchCheck, ShieldCheck, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, buttonClasses } from '../../../components/ui';
import { useAuth } from '../../../hooks/useAuth';
import { ProductStockBadge } from '../../products/components/ProductStockBadge';
import { useProductInventory } from '../hooks/useInventory';
import type { WiredStockMovementType } from '../types/inventory.types';
import { BranchStockBreakdown, StockError, StockScopeNote, useStockBranch } from './BranchStock';
import { MovementHistory } from './MovementHistory';
import { StockMovementDialog } from './StockMovementDialog';
import { ReportStockExceptionDialog } from './ReportStockExceptionDialog';
import type { StockExceptionKind } from '../api/stock-exceptions.api';
import { useHeldForProduct } from '../hooks/useStockExceptions';
import { VerifyOpeningCountDialog } from './VerifyOpeningCountDialog';
import { moveStockPath } from '../warehouses/warehouses.api';
import { usePlaces } from '../warehouses/places';

/** `onShowHistory` replaces the inline history with a button, for pages that show history in its own dialog. */
export const ProductInventoryPanel: React.FC<{ productId: string; onShowHistory?: (productName: string) => void }> = ({ productId, onShowHistory }) => {
  const { user } = useAuth();
  const scope = useStockBranch();
  const inventory = useProductInventory(productId);
  const [action, setAction] = useState<WiredStockMovementType | null>(null);
  const [verifyingOpeningCount, setVerifyingOpeningCount] = useState(false);
  const [reporting, setReporting] = useState<StockExceptionKind | null>(null);
  const held = useHeldForProduct(productId);
  const navigate = useNavigate();
  const location = useLocation();
  const places = usePlaces(scope.branchId, scope.canWrite);
  useEffect(() => { setAction(null); setVerifyingOpeningCount(false); setReporting(null); }, [scope.branchId]);
  // Back from the page reopens this product on the list it was opened from.
  const move = () => {
    const view = new URLSearchParams(location.search);
    view.set('product', productId);
    view.set('section', 'stock');
    navigate(moveStockPath({ branchId: scope.branchId!, productId, back: `${location.pathname}?${view}` }));
  };
  const data = inventory.data;
  if (inventory.isLoading) return <p className="text-sm text-slate-500">Loading inventory…</p>;
  if (inventory.isError || !data) return <StockError error={inventory.error} />;
  const unassigned = (data.stock?.unassigned ?? 0) > 0;
  const canOpen = scope.canWrite && !unassigned && data.product.stockQuantity === 0;
  const canCount = scope.canWrite && data.product.trackStock && (data.onboardingStatus === 'ONBOARDED' || !unassigned && data.product.stockQuantity > 0);
  const onboarded = data.onboardingStatus === 'ONBOARDED';
  const sellableHere = scope.branchId ? data.stock?.branches.find(row => row.branchId === scope.branchId)?.quantity ?? data.product.stockQuantity : 0;
  const canReport = scope.canWrite && data.product.trackStock && onboarded && sellableHere > 0;
  const heldRows = (held.data ?? []).filter(row => row.quantity > 0);
  const exceptionUnits = (kind: StockExceptionKind) => heldRows.filter(row => row.kind === kind).reduce((sum, row) => sum + row.quantity, 0);
  type Action = { type: WiredStockMovementType; label: string; icon: React.ElementType; admin?: boolean; group: 'everyday' | 'problem' };
  const actions: Action[] = [
    { type: 'MANUAL_ADD', label: 'Add', icon: PackagePlus, group: 'everyday' },
    { type: 'STOCK_COUNT', label: 'Count', icon: SearchCheck, admin: true, group: 'everyday' },
    { type: 'RETURN_TO_STOCK', label: 'Return', icon: RotateCcw, group: 'everyday' },
    { type: 'MANUAL_REMOVE', label: 'Remove', icon: Minus, admin: true, group: 'problem' },
    { type: 'DAMAGE_LOSS', label: 'Damage or loss', icon: Trash2, admin: true, group: 'problem' },
  ];
  const actionDisabled = ({ type, admin }: Action) => !scope.canWrite || (type === 'STOCK_COUNT' ? !canCount : !data.product.trackStock || !onboarded) || Boolean(admin && user?.role !== 'ADMIN');

  return <div className="space-y-4">
    <StockScopeNote />
    {data.stock && <BranchStockBreakdown stock={data.stock} productId={data.product.trackStock ? productId : undefined} />}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-4"><div><p className="text-xs text-slate-500">Stock in this view</p><p className="text-3xl font-bold tabular-nums">{!data.product.trackStock || data.product.stockStatus === 'NOT_COUNTED' ? '-' : data.product.stockQuantity}</p></div><ProductStockBadge status={data.product.stockStatus} /></div>
    {data.onboardingStatus === 'PENDING_ONBOARDING' && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">This branch needs a verified count before selling. Place unassigned goods first.</span>{user?.role === 'ADMIN' && <Button size="sm" icon={<ShieldCheck />} disabled={!canOpen} onClick={() => setVerifyingOpeningCount(true)}>Verify Opening Count</Button>}</div>}
    {data.onboardingStatus === 'NOT_IN_INVENTORY' && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"><span className="min-w-0 flex-1">This product is not in inventory</span>{user?.role === 'ADMIN' && <Button size="sm" variant="secondary" icon={<ShieldCheck />} disabled={!canOpen} onClick={() => setVerifyingOpeningCount(true)}>Verify Opening Count</Button>}</div>}
    <section aria-label="Everyday stock changes" className="space-y-2"><h4 className="text-xs font-semibold uppercase text-slate-500">Everyday</h4><div className="flex flex-wrap gap-2">{actions.filter(item => item.group === 'everyday').map(item => <Button key={item.type} variant="secondary" size="sm" icon={<item.icon />} disabled={actionDisabled(item)} onClick={() => setAction(item.type)}>{item.label}</Button>)}</div></section>
    {places.has && data.product.trackStock && <Button variant="secondary" size="sm" icon={<ArrowRightLeft />} onClick={move}>Move stock</Button>}
    <section aria-label="Stock problems" className="space-y-2"><h4 className="text-xs font-semibold uppercase text-slate-500">Problems</h4><div className="flex flex-wrap gap-2">{actions.filter(item => item.group === 'problem').map(item => <Button key={item.type} variant="secondary" size="sm" icon={<item.icon />} disabled={actionDisabled(item)} onClick={() => setAction(item.type)}>{item.label}</Button>)}<Button variant="secondary" size="sm" icon={<PackageX />} disabled={!canReport} onClick={() => setReporting('MISSING')}>Report missing</Button><Button variant="secondary" size="sm" icon={<Ban />} disabled={!canReport} onClick={() => setReporting('NOT_SELLABLE')}>Set aside</Button></div></section>
    {heldRows.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm">{exceptionUnits('MISSING') > 0 && <Link className={buttonClasses('secondary', 'sm')} to={`/inventory/stock-exceptions?tab=MISSING&product=${productId}`}><PackageX className="h-3.5 w-3.5" aria-hidden="true" />Missing – to check: {exceptionUnits('MISSING')}</Link>}{exceptionUnits('NOT_SELLABLE') > 0 && <Link className={buttonClasses('secondary', 'sm')} to={`/inventory/stock-exceptions?tab=NOT_SELLABLE&product=${productId}`}><Ban className="h-3.5 w-3.5" aria-hidden="true" />Not sellable: {exceptionUnits('NOT_SELLABLE')}</Link>}<span className="text-xs text-slate-500">Held {heldRows.reduce((n, row) => n + row.heldQuantity, 0)} · outside sellable stock</span></div>}
    {onShowHistory
      ? <Button variant="secondary" size="sm" icon={<History />} onClick={() => onShowHistory(data.product.name)}>Stock history</Button>
      : <div><h4 className="mb-2 text-sm font-semibold uppercase text-slate-700">Movement history</h4><MovementHistory movements={data.recentMovements} /></div>}
    <StockMovementDialog productId={productId} productName={data.product.name} currentQuantity={data.product.stockQuantity} type={action} onClose={() => setAction(null)} />
    <ReportStockExceptionDialog productId={productId} productName={data.product.name} available={sellableHere} kind={reporting} onClose={() => setReporting(null)} />
    <VerifyOpeningCountDialog productId={productId} productName={data.product.name} open={verifyingOpeningCount} onClose={() => setVerifyingOpeningCount(false)} />
  </div>;
};
