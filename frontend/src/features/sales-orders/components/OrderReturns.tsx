import { RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge, Card, CardHeader } from '../../../components/ui';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import type { SalesOrder } from '../types/sales-orders.types';
import { REFUND_LABELS } from '../utils/return-labels';

/** The returns posted against this sale, and how each was refunded. */
export function OrderReturns({ order }: { order: SalesOrder }) {
  if (!order.returns?.length) return null;
  return <Card>
    <CardHeader title="Returns and refunds / المرتجعات والاسترداد" icon={<RotateCcw />} />
    <ul className="divide-y divide-slate-100">{order.returns.map((entry) => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
      <div className="min-w-0">
        <Link className="font-semibold text-brand-700 hover:underline" to={`/sales-returns/${entry.id}`}><bdi dir="ltr">{entry.returnNumber}</bdi></Link>
        <p className="text-xs text-slate-500"><bdi>{formatBusinessDate(entry.returnDate)}</bdi> · {entry.reversesReturnId ? 'Reversal / عكس مرتجع' : REFUND_LABELS[entry.refundMethod]}</p>
      </div>
      <div className="flex items-center gap-2">
        {entry.reversal && <Badge tone="danger">Reversed / معكوس</Badge>}
        <bdi className="font-semibold tabular-nums">{formatMoney(entry.totalIncVat, order.currency)}</bdi>
      </div>
    </li>)}</ul>
  </Card>;
}
