import type { SalesAnalyticsData } from '../../types';
import { FULFILLMENT_STATUS_LABELS } from '../../../sales-orders/utils/sales-order-labels';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

const STATUS_ORDER = Object.keys(FULFILLMENT_STATUS_LABELS);

/** Nine possible states: too many for a ring, so a labelled bar list in workflow order. */
export function SalesFulfillmentStatusDonut({ data }: { data: SalesAnalyticsData['fulfillmentStatusDistribution'] }) {
  const rows = data
    .map((row) => ({ ...row, label: FULFILLMENT_STATUS_LABELS[row.status as keyof typeof FULFILLMENT_STATUS_LABELS] ?? row.status }))
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <ChartFrame
      title={{ en: 'Fulfillment Status', ar: 'حالة التنفيذ' }}
      summary={[{ label: 'Orders', value: total.toLocaleString('en-US') }]}
      rows={rows}
      columns={[{ key: 'label', label: 'Status' }, { key: 'count', label: 'Orders' }]}
      height="auto"
    >
      <BarList rows={rows.map((row) => ({ key: row.status, label: row.label, value: row.count }))} color="var(--viz-blue)" hideZero />
    </ChartFrame>
  );
}
