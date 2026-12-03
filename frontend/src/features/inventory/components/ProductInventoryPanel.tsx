import React, { useEffect, useState } from 'react';
import { AlertTriangle, Minus, PackagePlus, RotateCcw, SearchCheck, ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../../../hooks/useAuth';
import { ProductStockBadge } from '../../products/components/ProductStockBadge';
import { useProductInventory } from '../hooks/useInventory';
import type { WiredStockMovementType } from '../types/inventory.types';
import { BranchStockBreakdown, StockError, StockScopeNote, useStockBranch } from './BranchStock';
import { MovementHistory } from './MovementHistory';
import { StockMovementDialog } from './StockMovementDialog';
import { VerifyOpeningCountDialog } from './VerifyOpeningCountDialog';

export const ProductInventoryPanel: React.FC<{ productId: string }> = ({ productId }) => {
  const { user } = useAuth();
  const scope = useStockBranch();
  const inventory = useProductInventory(productId);
  const [action, setAction] = useState<WiredStockMovementType | null>(null);
  const [verifyingOpeningCount, setVerifyingOpeningCount] = useState(false);
  useEffect(() => { setAction(null); setVerifyingOpeningCount(false); }, [scope.branchId]);
  const data = inventory.data;
  if (inventory.isLoading) return <p className="text-sm text-slate-500">Loading inventory… / جارٍ تحميل المخزون</p>;
  if (inventory.isError || !data) return <StockError error={inventory.error} />;
  const unassigned = (data.stock?.unassigned ?? 0) > 0;
  const canOpen = scope.canWrite && !unassigned && data.product.stockQuantity === 0;
  const canCount = scope.canWrite && data.product.trackStock && (data.onboardingStatus === 'ONBOARDED' || !unassigned && data.product.stockQuantity > 0);
  const onboarded = data.onboardingStatus === 'ONBOARDED';
  const actions: Array<{ type: WiredStockMovementType; label: string; icon: React.ElementType; admin?: boolean }> = [
    { type: 'MANUAL_ADD', label: 'Add / إضافة', icon: PackagePlus },
    { type: 'MANUAL_REMOVE', label: 'Remove / إزالة', icon: Minus, admin: true },
    { type: 'STOCK_COUNT', label: 'Count / جرد', icon: SearchCheck, admin: true },
    { type: 'DAMAGE_LOSS', label: 'Damage/loss / تلف أو فقدان', icon: Trash2, admin: true },
    { type: 'RETURN_TO_STOCK', label: 'Return / إعادة', icon: RotateCcw },
  ];

  return <div className="space-y-4">
    <StockScopeNote />
    {data.stock && <BranchStockBreakdown stock={data.stock} />}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-4"><div><p className="text-xs text-slate-500">Stock in this view / المخزون في هذا العرض</p><p className="text-3xl font-bold tabular-nums">{data.product.stockQuantity}</p></div><ProductStockBadge status={data.product.stockStatus} /></div>
    {data.onboardingStatus === 'PENDING_ONBOARDING' && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">This branch needs a verified count before selling. Place unassigned goods first. / يحتاج هذا الفرع جردًا مؤكدًا قبل البيع. وزّع البضاعة غير الموزعة أولًا.</span>{user?.role === 'ADMIN' && <button type="button" disabled={!canOpen} onClick={() => setVerifyingOpeningCount(true)} className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white"><ShieldCheck className="h-4 w-4" />Verify Opening Count / تأكيد الجرد الافتتاحي</button>}</div>}
    {data.onboardingStatus === 'NOT_IN_INVENTORY' && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"><span className="min-w-0 flex-1">This product is not in inventory / هذا المنتج غير مُدرج في المخزون</span>{user?.role === 'ADMIN' && <button type="button" disabled={!canOpen} onClick={() => setVerifyingOpeningCount(true)} className="inline-flex items-center gap-2 rounded-lg border border-brand-600 bg-white px-3 py-2 text-xs font-semibold text-brand-700"><ShieldCheck className="h-4 w-4" />Verify Opening Count / تأكيد الجرد الافتتاحي</button>}</div>}
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{actions.map(({ type, label, icon: Icon, admin }) => <button key={type} type="button" disabled={!scope.canWrite || (type === 'STOCK_COUNT' ? !canCount : !data.product.trackStock || !onboarded) || Boolean(admin && user?.role !== 'ADMIN')} onClick={() => setAction(type)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"><Icon className="h-4 w-4" />{label}</button>)}</div>
    <div><h4 className="mb-2 text-sm font-semibold uppercase text-slate-700">Movement history / سجل الحركات</h4><MovementHistory movements={data.recentMovements} /></div>
    <StockMovementDialog productId={productId} productName={data.product.name} currentQuantity={data.product.stockQuantity} type={action} onClose={() => setAction(null)} />
    <VerifyOpeningCountDialog productId={productId} productName={data.product.name} open={verifyingOpeningCount} onClose={() => setVerifyingOpeningCount(false)} />
  </div>;
};
