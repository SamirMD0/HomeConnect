import { useAuth } from '../../../hooks/useAuth';
import { formatUsdCost } from '../../../../../shared/money-format';
import { CostBasisBadge } from '../../inventory/components/CostBasisBadge';
import type { InventoryLossReport, PeriodProfit } from '../types/inventory-cost.types';

const lossNames: Record<string, [string, string]> = {
  DAMAGE_LOSS: ['Damaged or lost stock', 'بضاعة تالفة أو مفقودة'],
  STOCK_COUNT: ['Stock count loss', 'نقص الجرد'],
  UNASSIGNED_WRITE_OFF: ['Unassigned stock written off', 'شطب بضاعة غير موزعة'],
  DAMAGED_RETURN_LOSS: ['Damaged return', 'مرتجع تالف'],
  DAMAGED_RETURN_RECOVERY: ['Damaged return put back in stock', 'إعادة مرتجع تالف إلى المخزون'],
  TRANSFER_LOSS: ['Transfer shortage', 'نقص التحويل'],
};

export function CostReportNotes({summary, losses}: {summary: Record<string, unknown>; losses?: InventoryLossReport}) {
  const {user} = useAuth();
  if (user?.role !== 'ADMIN') return null;
  return <div className="space-y-4">
    <section aria-label="Cost basis" className="rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-slate-800">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Cost basis / <span lang="ar" dir="rtl">أساس التكلفة</span></h2><CostBasisBadge basis={String(summary.costBasis ?? 'ESTIMATED')} /></div>
      <p className="mt-2">Saved sale costs are used where available. Old sales use an estimated cost. / <span lang="ar" dir="rtl">نعتمد التكلفة المحفوظة للبيع؛ تكلفة المبيعات القديمة تقديرية.</span></p>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
        <div><dt>Estimated sale lines / <span lang="ar" dir="rtl">بنود بيع تقديرية</span></dt><dd className="font-semibold"><bdi>{String(summary.estimatedLineCount ?? '—')}</bdi></dd></div>
        <div><dt>Sales value of estimated lines / <span lang="ar" dir="rtl">قيمة المبيعات التقديرية</span></dt><dd className="font-semibold"><bdi>{formatUsdCost(typeof summary.estimatedSalesValue === 'string' ? summary.estimatedSalesValue : null)}</bdi></dd></div>
      </dl>
      {Number(summary.productsWithoutCost) > 0 && <p role="alert" className="mt-3 font-semibold text-red-800"><bdi>{Number(summary.productsWithoutCost)}</bdi> sold {Number(summary.productsWithoutCost) === 1 ? 'product has' : 'products have'} no cost, so their profit is overstated. Add a cost price to fix it. / <span lang="ar" dir="rtl"><bdi>{Number(summary.productsWithoutCost)}</bdi> من المنتجات المباعة بلا تكلفة، لذلك ربحها مبالغ فيه. أضف سعر التكلفة لتصحيحه.</span></p>}
    </section>
    <LossesSection losses={losses} />
  </div>;
}

export function LossesSection({losses}: {losses?: InventoryLossReport}) {
  return <section aria-label="Losses" className="rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold text-slate-900">Losses / <span lang="ar" dir="rtl">الخسائر</span></h2><strong className="tabular-nums text-slate-900"><bdi>{formatUsdCost(losses?.totalLossUsd)}</bdi> <span className="text-xs">USD</span></strong></div>
    <p className="mt-1 text-xs text-slate-600">Shown separately from cost of goods. Recovery credits appear on the date stock is returned. / <span lang="ar" dir="rtl">منفصلة عن تكلفة البضاعة المباعة. يُسجّل تخفيض الخسارة بتاريخ إعادة البضاعة.</span></p>
    {!losses ? <p className="mt-3 text-sm text-slate-600">Loss figures unavailable. Refresh after updating the server. / <span lang="ar" dir="rtl">أرقام الخسائر غير متوفرة. حدّث الخادم ثم أعد التحميل.</span></p> : !losses.rows.length ? <p className="mt-3 text-sm text-slate-600">No losses in this period. / <span lang="ar" dir="rtl">لا خسائر في هذه الفترة.</span></p> : <ul className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto text-sm print:max-h-none print:overflow-visible">{losses.rows.map((row, index) => <li key={`${row.id}-${row.kind}-${index}`} className="flex flex-wrap justify-between gap-2 py-2"><span>{lossNames[row.kind]?.[0] ?? row.kind} / <span lang="ar" dir="rtl">{lossNames[row.kind]?.[1] ?? row.kind}</span> · <CostBasisBadge basis={row.costBasis} /></span><bdi className="font-semibold tabular-nums">{formatUsdCost(row.amountUsd)}</bdi></li>)}</ul>}
  </section>;
}

export function PeriodProfitSection({profit}: {profit: PeriodProfit}) {
  const {user} = useAuth();
  if (user?.role !== 'ADMIN') return null;
  return <section className="space-y-4" aria-label="Saved-cost profit">
    <h2 className="text-lg font-semibold text-slate-900">Gross profit · USD / <span lang="ar" dir="rtl">الربح الإجمالي</span></h2>
    <dl className="grid gap-4 sm:grid-cols-3">{[['Net sales / صافي المبيعات', profit.netSales], ['Cost of goods / تكلفة البضاعة المباعة', profit.costOfGoods], ['Gross profit / الربح الإجمالي', profit.grossProfit]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><dt className="text-sm text-slate-600">{label}</dt><dd className="mt-2 text-xl font-semibold tabular-nums"><bdi>{formatUsdCost(value)}</bdi></dd></div>)}</dl>
    <CostReportNotes summary={{...profit}} losses={profit.losses} />
  </section>;
}
