import { Label, Pie, PieChart } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '../../../../components/shadcn/chart';

export interface StatusDonutRow {
  key: string;
  label: string;
  count: number;
  color: string;
}

/** Ring for a small part-to-whole (<= 5 states): total in the middle, labelled legend beside it. */
export function StatusDonut({ rows, unit }: { rows: StatusDonutRow[]; unit: string }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total === 0) {
    return (
      <p className="flex h-full items-center justify-center text-sm text-slate-500">Nothing to show for this range / لا شيء لعرضه</p>
    );
  }
  const config = Object.fromEntries(rows.map((row) => [row.key, { label: row.label.split(' / ')[0], color: row.color }])) satisfies ChartConfig;
  const data = rows.map((row) => ({ key: row.key, count: row.count, fill: row.color }));
  return (
    <div className="grid h-full items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <ChartContainer config={config} className="mx-auto aspect-square h-full max-h-[220px] w-full">
        <PieChart>
          <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel nameKey="key" />} />
          <Pie data={data} dataKey="count" nameKey="key" innerRadius="62%" outerRadius="92%" paddingAngle={2} cornerRadius={4} stroke="#ffffff" strokeWidth={2}>
            <Label
              content={({ viewBox }) => {
                if (!viewBox || !('cx' in viewBox)) return null;
                return (
                  <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                    <tspan x={viewBox.cx} y={viewBox.cy} className="fill-slate-900 text-2xl font-bold">
                      {total.toLocaleString('en-US')}
                    </tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 20} className="fill-slate-500 text-xs">
                      {unit}
                    </tspan>
                  </text>
                );
              }}
            />
          </Pie>
        </PieChart>
      </ChartContainer>
      <ul className="space-y-2.5">
        {rows.map((row) => {
          const [en, ar] = row.label.split(' / ');
          const percent = total > 0 ? Math.round((row.count / total) * 100) : 0;
          return (
            <li key={row.key} className="flex items-center gap-2 text-sm">
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: row.color }} />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-slate-800">{en}</span>
                {ar && (
                  <span dir="rtl" className="ms-2 text-xs text-slate-500">
                    {ar}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900">{row.count.toLocaleString('en-US')}</span>
              <span className="w-9 shrink-0 text-right text-xs tabular-nums text-slate-500">{percent}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
