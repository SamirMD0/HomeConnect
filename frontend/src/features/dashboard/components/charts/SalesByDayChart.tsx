import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../../../../components/shadcn/chart';
import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { SalesAnalyticsData } from '../../types';
import { formatAxisDate, formatCompactMoney, formatTooltipMoney } from './chart-format';
import { ChartFrame } from './ChartFrame';

const config = { amount: { label: 'Sales', color: 'var(--viz-blue)' } } satisfies ChartConfig;

export function SalesByDayChart({ data }: { data: SalesAnalyticsData['salesByDay'] }) {
  const rows = data.map((row) => ({ date: row.date, amount: Number(row.amount), orders: row.orderCount }));
  const totalSales = rows.reduce((sum, row) => sum + row.amount, 0);
  const totalOrders = rows.reduce((sum, row) => sum + row.orders, 0);
  return (
    <ChartFrame
      title={{ en: 'Sales by Day', ar: 'المبيعات حسب اليوم' }}
      subtitle={{ en: 'Sales for each day in the selected range', ar: 'مبيعات كل يوم ضمن الفترة' }}
      summary={[
        { label: 'Sales / المبيعات', value: formatCompactMoney(totalSales), color: 'var(--viz-blue)' },
        { label: 'Orders / الطلبات', value: totalOrders.toLocaleString('en-US') },
      ]}
      rows={data}
      columns={[
        { key: 'date', label: 'Date / التاريخ' },
        { key: 'amount', label: 'Sales / المبيعات', format: (value) => formatMoney(String(value)) },
        { key: 'orderCount', label: 'Orders / الطلبات' },
      ]}
      height={260}
    >
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id="fill-sales-by-day" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-amount)" stopOpacity={0.28} />
              <stop offset="95%" stopColor="var(--color-amount)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={formatAxisDate} />
          <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tickFormatter={formatCompactMoney} />
          <ChartTooltip
            cursor={{ strokeDasharray: '4 4' }}
            content={<ChartTooltipContent indicator="line" labelFormatter={(value) => formatAxisDate(String(value))} valueFormatter={formatTooltipMoney} />}
          />
          <Area
            dataKey="amount"
            type="monotone"
            stroke="var(--color-amount)"
            strokeWidth={2}
            fill="url(#fill-sales-by-day)"
            dot={rows.length <= 2 ? { r: 4, fill: 'var(--color-amount)' } : false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: '#ffffff' }}
          />
        </AreaChart>
      </ChartContainer>
    </ChartFrame>
  );
}
