import type { SalesAnalyticsData } from '../../types';
import { BarList } from './BarList';
import { ChartFrame } from './ChartFrame';

export function TopProductsSoldChart({ data }: { data: SalesAnalyticsData['topProducts'] }) {
  return (
    <ChartFrame
      title={{ en: 'Top Products Sold', ar: 'المنتجات الأكثر مبيعاً' }}
      subtitle="Catalog products only / منتجات الكتالوج فقط"
      rows={data}
      columns={[{ key: 'productName', label: 'Product' }, { key: 'quantity', label: 'Quantity' }]}
      height="auto"
    >
      <BarList
        rows={data.map((row) => ({ key: row.productId, label: row.productName, value: row.quantity }))}
        color="var(--viz-magenta)"
        formatValue={(value) => `${value.toLocaleString('en-US')} sold`}
        sort
      />
    </ChartFrame>
  );
}
