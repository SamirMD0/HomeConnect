import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../../../../components/shadcn/chart';
import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { SupplierAnalyticsData } from '../../types';
import { formatAxisDate, formatCompactMoney, formatTooltipMoney } from './chart-format';
import { ChartFrame } from './ChartFrame';

const config = { paid: { label: 'Paid to suppliers', color: 'var(--viz-aqua)' } } satisfies ChartConfig;

export function SupplierPaymentTrendChart({ data }: { data: SupplierAnalyticsData['trend'] }) {
  const rows = data.map((row) => ({ bucket: row.bucket, paid: Number(row.paid) }));
  const total = rows.reduce((sum, row) => sum + row.paid, 0);
  return (
    <ChartFrame
      title={{ en: 'Supplier Payment Trend', ar: 'اتجاه دفعات المورّدين' }}
      subtitle="Money paid to suppliers in each period"
      summary={[{ label: 'Paid', value: formatCompactMoney(total), color: 'var(--viz-aqua)' }]}
      rows={data}
      columns={[{ key: 'bucket', label: 'Period' }, { key: 'paid', label: 'Paid', format: (v) => formatMoney(String(v)) }]}
      height={260}
    >
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id="fill-supplier-paid" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-paid)" stopOpacity={0.28} />
              <stop offset="95%" stopColor="var(--color-paid)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="bucket" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={formatAxisDate} />
          <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tickFormatter={formatCompactMoney} />
          <ChartTooltip
            cursor={{ strokeDasharray: '4 4' }}
            content={<ChartTooltipContent indicator="line" labelFormatter={(value) => formatAxisDate(String(value))} valueFormatter={formatTooltipMoney} />}
          />
          <Area
            dataKey="paid"
            type="monotone"
            stroke="var(--color-paid)"
            strokeWidth={2}
            fill="url(#fill-supplier-paid)"
            dot={rows.length <= 2 ? { r: 4, fill: 'var(--color-paid)' } : false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: '#ffffff' }}
          />
        </AreaChart>
      </ChartContainer>
    </ChartFrame>
  );
}
