import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '../../../../components/shadcn/chart';
import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { CustomerAnalyticsData } from '../../types';
import { formatAxisDate, formatCompactMoney, formatTooltipMoney } from './chart-format';
import { ChartFrame } from './ChartFrame';

const config = {
  collected: { label: 'Collections', color: 'var(--viz-blue)' },
  newDebt: { label: 'New debt', color: 'var(--viz-orange)' },
} satisfies ChartConfig;

export function CollectionsVsDebtChart({ data }: { data: CustomerAnalyticsData['trend'] }) {
  const rows = data.map((row) => ({ bucket: row.bucket, collected: Number(row.collected), newDebt: Number(row.newDebt) }));
  const totalCollected = rows.reduce((sum, row) => sum + row.collected, 0);
  const totalNewDebt = rows.reduce((sum, row) => sum + row.newDebt, 0);
  return (
    <ChartFrame
      title={{ en: 'Collections vs New Debt', ar: 'التحصيل مقابل الديون الجديدة' }}
      subtitle={{ en: 'Money collected against new debt in each period', ar: 'المحصّل مقابل الديون الجديدة في كل فترة' }}
      summary={[
        { label: 'Collected / المحصّل', value: formatCompactMoney(totalCollected), color: 'var(--viz-blue)' },
        { label: 'New debt / ديون جديدة', value: formatCompactMoney(totalNewDebt), color: 'var(--viz-orange)' },
      ]}
      rows={data}
      columns={[
        { key: 'bucket', label: 'Period / الفترة' },
        { key: 'collected', label: 'Collected / المحصّل', format: (value) => formatMoney(String(value)) },
        { key: 'newDebt', label: 'New debt / ديون جديدة', format: (value) => formatMoney(String(value)) },
      ]}
    >
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <LineChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="bucket"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={32}
            tickFormatter={formatAxisDate}
          />
          <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tickFormatter={formatCompactMoney} />
          <ChartTooltip
            cursor={{ strokeDasharray: '4 4' }}
            content={
              <ChartTooltipContent
                indicator="line"
                labelFormatter={(value) => formatAxisDate(String(value))}
                valueFormatter={formatTooltipMoney}
              />
            }
          />
          <Line
            dataKey="collected"
            type="monotone"
            stroke="var(--color-collected)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: '#ffffff' }}
          />
          <Line
            dataKey="newDebt"
            type="monotone"
            stroke="var(--color-newDebt)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: '#ffffff' }}
          />
        </LineChart>
      </ChartContainer>
    </ChartFrame>
  );
}
