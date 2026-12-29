import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { CustomerAnalyticsData } from '../../types';
import { formatCompactMoney, formatTooltipMoney } from './chart-format';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

/** Buckets stay in age order (newest to oldest) so the eye reads how debt is ageing. */
export function DebtAgeDistributionChart({ data }: { data: CustomerAnalyticsData['ageDistribution'] }) {
  const total = data.reduce((sum, bucket) => sum + Number(bucket.amount), 0);
  return (
    <ChartFrame
      title={{ en: 'Debt Age Distribution', ar: 'توزيع أعمار الديون' }}
      subtitle={{ en: 'How long open customer debt has been owed', ar: 'منذ متى والديون المفتوحة مستحقة' }}
      summary={[{ label: 'Open debt / الديون المفتوحة', value: formatCompactMoney(total) }]}
      rows={data}
      columns={[
        { key: 'label', label: 'Age / العمر' },
        { key: 'count', label: 'Items / العدد' },
        { key: 'amount', label: 'Amount / المبلغ', format: (v) => formatMoney(String(v)) },
      ]}
      height="auto"
    >
      <BarList
        rows={data.map((bucket) => ({
          key: bucket.key,
          label: bucket.label,
          detail: `${bucket.count} item${bucket.count === 1 ? '' : 's'}`,
          value: Number(bucket.amount),
        }))}
        color="var(--viz-blue)"
        formatValue={formatTooltipMoney}
      />
    </ChartFrame>
  );
}
