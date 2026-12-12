import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../../../../components/shadcn/chart';
import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { CustomerAnalyticsData } from '../../types';
import { formatAxisDate, formatCompactMoney, formatTooltipMoney } from './chart-format';
import { ChartFrame } from './ChartFrame';

const config = {
  collected: { label: 'Collections', color: 'var(--viz-blue)' },
  newDebt: { label: 'New debt', color: 'var(--viz-orange)' },
} satisfies ChartConfig;

export function MonthlyComparisonChart({ data }: { data: CustomerAnalyticsData['monthlyComparison'] }) {
  const rows = data.map((row) => ({ month: row.month, collected: Number(row.collected), newDebt: Number(row.newDebt) }));
  return (
    <ChartFrame
      title={{ en: 'Monthly Comparison', ar: 'المقارنة الشهرية' }}
      subtitle="Collections and new debt, month by month"
      summary={[
        { label: 'Collections', value: formatCompactMoney(rows.reduce((sum, row) => sum + row.collected, 0)), color: 'var(--viz-blue)' },
        { label: 'New debt', value: formatCompactMoney(rows.reduce((sum, row) => sum + row.newDebt, 0)), color: 'var(--viz-orange)' },
      ]}
      rows={data}
      columns={[
        { key: 'month', label: 'Month' },
        { key: 'collected', label: 'Collected', format: (v) => formatMoney(String(v)) },
        { key: 'newDebt', label: 'New debt', format: (v) => formatMoney(String(v)) },
      ]}
      height={260}
    >
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barGap={2} barCategoryGap="24%">
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatAxisDate} />
          <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tickFormatter={formatCompactMoney} />
          <ChartTooltip
            cursor={{ fill: 'var(--color-slate-100)' }}
            content={<ChartTooltipContent indicator="dot" labelFormatter={(value) => formatAxisDate(String(value))} valueFormatter={formatTooltipMoney} />}
          />
          <Bar dataKey="collected" fill="var(--color-collected)" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="newDebt" fill="var(--color-newDebt)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}
