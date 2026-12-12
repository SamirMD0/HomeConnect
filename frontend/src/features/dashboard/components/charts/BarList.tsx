export interface BarListRow {
  key: string;
  /** "English / عربي" labels are split so Arabic sits right-aligned and RTL. */
  label: string;
  value: number;
  /** Optional muted second line, e.g. a phone number or an item count. */
  detail?: string;
}

function splitLabel(label: string): { en: string; ar?: string } {
  const index = label.indexOf(' / ');
  if (index === -1) return { en: label };
  return { en: label.slice(0, index), ar: label.slice(index + 3) };
}

/**
 * Horizontal bars drawn as plain HTML rows: names never get cut off by an
 * axis, values sit at the row end, and one hue carries the whole list.
 * Used for rankings and for status breakdowns with too many slices for a ring.
 */
export function BarList({
  rows,
  color,
  formatValue = (value) => value.toLocaleString('en-US'),
  sort = false,
  hideZero = false,
}: {
  rows: BarListRow[];
  color: string;
  formatValue?: (value: number) => string;
  sort?: boolean;
  hideZero?: boolean;
}) {
  let shown = hideZero ? rows.filter((row) => row.value !== 0) : rows;
  if (sort) shown = [...shown].sort((a, b) => b.value - a.value);
  if (shown.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">Nothing to show for this range / لا شيء لعرضه</p>;
  }
  const max = Math.max(...shown.map((row) => Math.abs(row.value)), 0);

  return (
    <ul className="space-y-3">
      {shown.map((row) => {
        const width = max > 0 ? Math.round((Math.abs(row.value) / max) * 1000) / 10 : 0;
        const { en, ar } = splitLabel(row.label);
        return (
          <li key={row.key} className="min-w-0">
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate font-medium text-slate-800">{en}</span>
                {ar && (
                  <span dir="rtl" className="truncate text-xs text-slate-500">
                    {ar}
                  </span>
                )}
                {row.detail && <span className="truncate text-xs text-slate-400">{row.detail}</span>}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900">{formatValue(row.value)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div data-bar={row.key} className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
