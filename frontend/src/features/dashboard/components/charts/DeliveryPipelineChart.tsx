import type { SalesAnalyticsData } from '../../types';
import { FULFILLMENT_STATUS_LABELS } from '../../../sales-orders/utils/sales-order-labels';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

export function DeliveryPipelineChart({ data }: { data: SalesAnalyticsData['deliveryPipeline'] }) {
  const rows = data.map((row) => ({ ...row, label: FULFILLMENT_STATUS_LABELS[row.status as keyof typeof FULFILLMENT_STATUS_LABELS] ?? row.status }));
  return (
    <ChartFrame
      title={{ en: 'Delivery Pipeline', ar: 'مسار التوصيل' }}
      subtitle="Orders at each delivery stage"
      rows={rows}
      columns={[{ key: 'label', label: 'Stage' }, { key: 'count', label: 'Orders' }]}
      height="auto"
    >
      <BarList rows={rows.map((row) => ({ key: row.status, label: row.label, value: row.count }))} color="var(--viz-aqua)" />
    </ChartFrame>
  );
}
