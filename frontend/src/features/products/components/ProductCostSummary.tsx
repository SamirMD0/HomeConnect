import { formatMoney, formatUsdCost } from '../../../../../shared/money-format';
import { BilingualLabel } from '../../dashboard/components/layout/BilingualLabel';
import { CostBasisBadge } from '../../inventory/components/CostBasisBadge';
import type { Product } from '../types/product.types';

/** This section is mounted only for admins; labels keep their last-price input. */
export function ProductCostSummary({product}: {product: Product}) {
  const available = product.inventoryValueUsd !== undefined && product.valuedQuantity !== undefined;
  const lastPrice = product.costPrice ?? product.pricing?.costPrice;
  return <div className="space-y-4">
    <p className="text-sm leading-relaxed text-slate-600">One average across all branches, including goods in transit. / متوسط واحد لجميع الفروع، بما فيها البضاعة قيد النقل.</p>
    {!available ? <p role="status" className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Cost figures are not available for this product yet. / أرقام التكلفة غير متوفرة لهذا المنتج بعد.</p> : <>
      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
        <CostFact label={{en: 'Average cost (USD)', ar: 'متوسط التكلفة بالدولار'}} value={product.averageCostUsd == null ? 'No valued stock / لا مخزون مقيّم' : formatUsdCost(product.averageCostUsd)} />
        <CostFact label={{en: 'Inventory value (USD)', ar: 'قيمة المخزون بالدولار'}} value={formatUsdCost(product.inventoryValueUsd)} />
        <div><dt className="text-xs text-slate-600"><BilingualLabel label={{en: 'Cost basis', ar: 'أساس التكلفة'}} /></dt><dd className="mt-2"><CostBasisBadge basis={product.costBasis} /></dd></div>
        <CostFact label={{en: 'Valued units, including transit', ar: 'الوحدات المقيّمة، بما فيها قيد النقل'}} value={String(product.valuedQuantity)} />
      </dl>
      {product.costBasis === 'MISSING' && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No purchase cost is recorded for this stock. Its value is provisional. / لم تُسجّل تكلفة شراء لهذا المخزون. قيمته مؤقتة.</p>}
    </>}
    <dl><CostFact label={{en: 'Last purchase price', ar: 'سعر الشراء الأخير'}} value={lastPrice == null ? '—' : formatMoney(lastPrice, product.priceCurrency ?? 'USD')} /></dl>
    <p className="rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm text-brand-900">Labels and price rules use the last purchase price. / تستخدم الملصقات وقواعد التسعير سعر الشراء الأخير.</p>
  </div>;
}
function CostFact({label, value}: {label: {en: string; ar: string}; value: string}) {
  return <div className="min-w-0"><dt className="text-xs text-slate-600"><BilingualLabel label={label} /></dt>
    <dd className="mt-2 break-words text-base font-semibold tabular-nums text-slate-900"><bdi>{value}</bdi></dd></div>;
}
