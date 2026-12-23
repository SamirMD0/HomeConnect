import { formatMoney, formatUsdCost } from '../../../../../shared/money-format';
import { CostBasisBadge } from '../../inventory/components/CostBasisBadge';
import type { Product } from '../types/product.types';

/** This section is mounted only for admins; labels keep their last-price input. */
export function ProductCostSummary({product}: {product: Product}) {
  const available = product.inventoryValueUsd !== undefined && product.valuedQuantity !== undefined;
  const lastPrice = product.costPrice ?? product.pricing?.costPrice;
  return <div className="space-y-4">
    <p className="text-sm leading-relaxed text-slate-600">One average across all branches, including goods in transit.</p>
    {!available ? <p role="status" className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Cost figures are not available for this product yet.</p> : <>
      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
        <CostFact label='Average cost (USD)' value={product.averageCostUsd == null ? 'No valued stock' : formatUsdCost(product.averageCostUsd)} />
        <CostFact label='Inventory value (USD)' value={formatUsdCost(product.inventoryValueUsd)} />
        <div><dt className="text-xs text-slate-600">Cost basis</dt><dd className="mt-2"><CostBasisBadge basis={product.costBasis} /></dd></div>
        <CostFact label='Valued units, including transit' value={String(product.valuedQuantity)} />
      </dl>
      {product.costBasis === 'MISSING' && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No purchase cost is recorded for this stock. Its value is provisional.</p>}
    </>}
    <dl><CostFact label='Last purchase price' value={lastPrice == null ? '—' : formatMoney(lastPrice, product.priceCurrency ?? 'USD')} /></dl>
    <p className="rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm text-brand-900">Labels and price rules use the last purchase price.</p>
  </div>;
}
function CostFact({label, value}: {label: string; value: string}) {
  return <div className="min-w-0"><dt className="text-xs text-slate-600">{label}</dt>
    <dd className="mt-2 break-words text-base font-semibold tabular-nums text-slate-900"><bdi>{value}</bdi></dd></div>;
}
