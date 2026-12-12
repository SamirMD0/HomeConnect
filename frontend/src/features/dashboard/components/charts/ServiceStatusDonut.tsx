import type { ServiceAnalyticsData } from '../../types';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

/** Rows arrive in the service workflow order; kept as-is so each status always sits in the same place. */
export function ServiceStatusDonut({ data }: { data: ServiceAnalyticsData['statusDistribution'] }) {
  const total = data.reduce((sum, item) => sum + item.count, 0);
  return (
    <ChartFrame
      title={{ en: 'Service Status Distribution', ar: 'توزيع حالات الصيانة' }}
      summary={[{ label: 'Jobs', value: total.toLocaleString('en-US') }]}
      rows={data}
      columns={[{ key: 'label', label: 'Status' }, { key: 'count', label: 'Jobs' }]}
      height="auto"
    >
      <BarList rows={data.map((row) => ({ key: row.status, label: row.label, value: row.count }))} color="var(--viz-blue)" hideZero />
    </ChartFrame>
  );
}
