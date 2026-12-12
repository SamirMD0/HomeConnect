import type { SalesAnalyticsData } from '../../types';
import { PAYMENT_STATUS_LABELS } from '../../../sales-orders/utils/sales-order-labels';
import { ChartFrame } from './ChartFrame';
import { StatusDonut } from './StatusDonut';

// Colour follows the status, not its position in the response.
const STATUS_COLORS: Record<string, string> = {
  UNPAID: 'var(--viz-orange)',
  PARTIALLY_PAID: 'var(--viz-yellow)',
  PAID: 'var(--viz-aqua)',
};

export function SalesPaymentStatusDonut({ data }: { data: SalesAnalyticsData['paymentStatusDistribution'] }) {
  const rows = data.map((row) => ({ ...row, label: PAYMENT_STATUS_LABELS[row.status as keyof typeof PAYMENT_STATUS_LABELS] ?? row.status }));
  return (
    <ChartFrame
      title={{ en: 'Payment Status', ar: 'حالة الدفع' }}
      rows={rows}
      columns={[{ key: 'label', label: 'Status' }, { key: 'count', label: 'Orders' }]}
      height={220}
    >
      <StatusDonut
        unit="orders"
        rows={rows.map((row) => ({ key: row.status, label: row.label, count: row.count, color: STATUS_COLORS[row.status] ?? 'var(--viz-magenta)' }))}
      />
    </ChartFrame>
  );
}
