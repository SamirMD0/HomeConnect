import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { CustomerAnalyticsData } from '../../types';
import { formatTooltipMoney } from './chart-format';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

export function TopDebtorsChart({ data }: { data: NonNullable<CustomerAnalyticsData['topDebtors']> }) {
  return (
    <ChartFrame
      title={{ en: 'Top Debtors', ar: 'أكبر المدينين' }}
      subtitle={{ en: 'Customers owing the most right now', ar: 'العملاء الأكثر مديونية الآن' }}
      rows={data}
      columns={[
        { key: 'customerName', label: 'Customer / العميل' },
        { key: 'phone', label: 'Phone / الهاتف' },
        { key: 'outstanding', label: 'Outstanding / غير المسدد', format: (v) => formatMoney(String(v)) },
      ]}
      height="auto"
    >
      <BarList
        rows={data.map((row) => ({ key: row.customerId, label: row.customerName, detail: row.phone, value: Number(row.outstanding) }))}
        color="var(--viz-orange)"
        formatValue={formatTooltipMoney}
        sort
      />
    </ChartFrame>
  );
}
