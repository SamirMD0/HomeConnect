import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../../../../components/shadcn/chart';
import { formatMoney } from '../../../customer-financial/utils/financial-format';
import type { MonthEndMovement } from '../../types';
import { formatCompactMoney, formatTooltipMoney } from './chart-format';
import { ChartFrame } from './ChartFrame';

const config = { amount: { label: 'Amount' } } satisfies ChartConfig;

/** Opening -> movements -> closing for the month. Few bars, so each carries its own short label. */
export function DebtMovementChart({ data }: { data: MonthEndMovement }) {
  const rows = [
    { step: 'Opening', amount: Number(data.opening), display: data.opening, color: 'var(--viz-blue)' },
    { step: 'New', amount: Number(data.newAmount), display: data.newAmount, color: 'var(--viz-orange)' },
    { step: 'Collected', amount: -Number(data.collected), display: `-${data.collected}`, color: 'var(--viz-aqua)' },
    ...(data.nonReceivableCollected
      ? [{ step: 'Counter cash', amount: Number(data.nonReceivableCollected), display: data.nonReceivableCollected, color: 'var(--viz-yellow)' }]
      : []),
    { step: 'Adjusted', amount: Number(data.adjustments), display: data.adjustments, color: 'var(--viz-magenta)' },
    { step: 'Closing', amount: Number(data.closing), display: data.closing, color: data.reconciled ? '#099F69' : '#D02241' },
  ];
  return (
    <ChartFrame
      title={{ en: 'Debt Movement', ar: 'حركة الديون' }}
      subtitle={data.reconciled ? 'Opening plus movements matches the closing balance' : 'Closing balance does not match the movements — check the month'}
      rows={rows}
      columns={[{ key: 'step', label: 'Movement' }, { key: 'display', label: 'Amount', format: (v) => formatMoney(String(v)) }]}
      height={260}
    >
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <BarChart data={rows} margin={{ top: 20, right: 8, left: 4, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="step" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
          <YAxis tickLine={false} axisLine={false} width={52} tickMargin={4} tickFormatter={formatCompactMoney} />
          <ReferenceLine y={0} stroke="var(--color-slate-300)" />
          <ChartTooltip cursor={{ fill: 'var(--color-slate-100)' }} content={<ChartTooltipContent hideIndicator valueFormatter={formatTooltipMoney} />} />
          <Bar dataKey="amount" radius={4} maxBarSize={44}>
            {rows.map((row) => (
              <Cell key={row.step} fill={row.color} />
            ))}
            <LabelList
              dataKey="amount"
              position="top"
              className="fill-slate-700"
              fontSize={11}
              fontWeight={600}
              formatter={(value: unknown) => formatCompactMoney(Number(value))}
            />
          </Bar>
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}
