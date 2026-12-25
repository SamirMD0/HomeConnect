import { Badge } from '../../../components/ui';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import type { SalesReturn } from '../types/sales-orders.types';
import { DISPOSITION_LABELS } from '../utils/return-labels';

/** On screen only, above the printed document: where the money went and what state the goods are in. */
export function ReturnBreakdown({ salesReturn }: { salesReturn: SalesReturn }) {
  const money = [
    { label: 'Off the debt / حُسم من الدين', value: salesReturn.receivableReliefAmount },
    { label: 'Cash refunded / استرداد نقدي', value: salesReturn.cashRefund?.amount ?? '0' },
    { label: 'Store credit / رصيد للعميل', value: salesReturn.customerCredit?.issuedAmount ?? '0' },
  ];
  return <div className="no-print mx-auto max-w-[210mm] space-y-3">
    {/* A reversal carries negative figures; its document shows them as saved. */}
    {!salesReturn.reversesReturn && <section aria-label="Refund breakdown" className="rounded-xl border border-slate-200 bg-white p-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        {money.map((entry) => <div key={entry.label} className="min-w-0">
          <dt className="text-xs text-slate-500">{entry.label}</dt>
          <dd className="text-base font-semibold tabular-nums text-slate-900"><bdi>{formatMoney(entry.value, salesReturn.currency)}</bdi></dd>
        </div>)}
      </dl>
    </section>}
    <section aria-label={salesReturn.reversesReturn ? 'Items reversed' : 'Item condition'} className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-semibold text-slate-900">{salesReturn.reversesReturn ? 'Items reversed / الأصناف المعكوسة' : 'Item condition / حالة الأصناف'}</h2>
      <ul className="mt-2 divide-y divide-slate-100">{salesReturn.items.map((item) => <li key={item.id} className="py-2 text-sm">
        <p className="user-text font-medium text-slate-900"><bdi>{item.productNameSnapshot}</bdi></p>
        <div className="flex flex-wrap items-center gap-2 text-slate-600">
          <bdi className="tabular-nums">× {Math.abs(item.quantity)}</bdi>
          <Badge tone={item.stockDisposition === 'SELLABLE' ? 'neutral' : 'warning'}>{DISPOSITION_LABELS[item.stockDisposition]}</Badge>
          {item.conditionNote && <bdi className="user-text">{item.conditionNote}</bdi>}
        </div>
      </li>)}</ul>
    </section>
  </div>;
}
