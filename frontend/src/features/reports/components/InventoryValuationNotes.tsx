import { Link } from 'react-router-dom';
import { formatUsdCost } from '../../../../../shared/money-format';
import { CostBasisBadge } from '../../inventory/components/CostBasisBadge';
import type { ReportRowsEnvelope } from '../types/report-rows.types';

export function InventoryValuationNotes({data}: {data: ReportRowsEnvelope['data']}) {
  return <>
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Cost basis / <span lang="ar" dir="rtl">أساس التكلفة</span></h2><CostBasisBadge basis={data.costBasis ?? String(data.summary.costBasis ?? '')} /></div>
      <p className="mt-2 text-sm text-slate-600">One average cost per product across all branches. Missing costs are excluded from known value. / <span lang="ar" dir="rtl">متوسط تكلفة واحد لكل منتج في جميع الفروع. التكلفة غير المعروفة غير مشمولة بالقيمة المعروفة.</span></p>
      {!!data.missingCostProducts?.length && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><h3 className="font-semibold">Missing costs / <span lang="ar" dir="rtl">تكاليف غير معروفة</span></h3><ul className="mt-1 list-inside list-disc">{data.missingCostProducts.map(product => <li key={product.id}><Link className="underline" to={`/products?focus=${product.id}`}><bdi>{product.name}</bdi></Link></li>)}</ul></div>}
    </section>
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold">In transit — outside on-hand / <span lang="ar" dir="rtl">بالطريق — خارج المتوفر</span></h2><bdi className="font-semibold tabular-nums">{formatUsdCost(typeof data.summary.inTransitValue === 'string' ? data.summary.inTransitValue : null)}</bdi></div>
      <ul className="mt-3 divide-y divide-slate-100 text-sm">{data.inTransit?.map((line, index) => <li key={`${line.transfer.id}-${line.productId}-${index}`} className="flex flex-wrap items-baseline justify-between gap-3 py-2"><div className="min-w-0"><bdi>{line.product.name}</bdi><p className="mt-1 text-xs text-slate-600"><bdi>{line.transfer.fromBranch.name}</bdi> → <bdi>{line.transfer.toBranch.name}</bdi> · <Link className="text-brand-700 underline" to={`/inventory/transfers/${line.transfer.id}`}><bdi>{line.transfer.number}</bdi></Link></p></div><div className="flex flex-wrap items-baseline gap-3"><bdi>{line.quantity}</bdi><bdi className="font-semibold tabular-nums">{formatUsdCost(line.stockValue)}</bdi><CostBasisBadge basis={line.costBasis} /></div></li>)}</ul>
      {!data.inTransit?.length && <p className="mt-2 text-sm text-slate-500">No goods in transit / <span lang="ar" dir="rtl">لا بضاعة بالطريق</span></p>}
    </section>
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold">Held in stock exceptions — still owned / <span lang="ar" dir="rtl">محجوز في استثناءات المخزون — ما زال مملوكًا</span></h2><bdi className="font-semibold tabular-nums">{formatUsdCost(typeof data.summary.heldValue === 'string' ? data.summary.heldValue : null)}</bdi></div>
      <ul className="mt-3 divide-y divide-slate-100 text-sm">{data.held?.map((line) => <li key={line.exceptionId} className="flex flex-wrap items-baseline justify-between gap-3 py-2"><div className="min-w-0"><bdi>{line.product.name}</bdi><p className="mt-1 text-xs text-slate-600"><bdi>{line.branchName}</bdi> · <Link className={line.kind === 'MISSING' ? 'text-rose-700 underline' : 'text-brand-700 underline'} to={`/inventory/stock-exceptions?entry=${line.exceptionId}`}>{line.kind === 'MISSING' ? 'Missing – to check' : 'Not sellable'}</Link></p></div><div className="flex flex-wrap items-baseline gap-3"><bdi>{line.quantity}</bdi><bdi className="font-semibold tabular-nums">{formatUsdCost(line.stockValue)}</bdi><CostBasisBadge basis={line.costBasis} /></div></li>)}</ul>
      {!data.held?.length && <p className="mt-2 text-sm text-slate-500">Nothing held / <span lang="ar" dir="rtl">لا شيء محجوز</span></p>}
    </section>
  </>;
}
