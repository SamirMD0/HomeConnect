import { useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import type { BilingualText } from '../../config/dashboard-labels';
import { BilingualLabel } from '../layout/BilingualLabel';
import { ChartViewport } from './ChartViewport';

export interface ChartTableColumn<T> {
  key: keyof T;
  label: string;
  format?: (value: T[keyof T]) => ReactNode;
}

export interface ChartSummaryItem {
  label: string;
  value: string;
  /** Series color: a small swatch ties the number to its line or bar. */
  color?: string;
}

/**
 * Consistent card around every dashboard chart: bilingual title, optional
 * subtitle and headline numbers, and a switch to a scrollable table view for
 * accessibility and copy/paste.
 */
export function ChartFrame<T extends object>({
  title,
  subtitle,
  children,
  rows,
  columns,
  height = 280,
  summary,
}: {
  title: BilingualText;
  subtitle?: string | BilingualText;
  children: ReactNode;
  rows: T[];
  columns: Array<ChartTableColumn<T>>;
  /** Fixed plot height for Recharts; 'auto' lets plain-HTML content size itself. */
  height?: number | 'auto';
  summary?: ChartSummaryItem[];
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <div className="viz-root flex min-w-0 flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-bold tracking-tight text-slate-900">
            <BilingualLabel label={title} compact />
          </h3>
          {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{typeof subtitle === 'string' ? subtitle : subtitle.en}</p>}
          {subtitle && typeof subtitle !== 'string' && <p lang="ar" className="truncate text-xs text-slate-500"><bdi dir="rtl">{subtitle.ar}</bdi></p>}
          {summary && summary.length > 0 && (
            <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
              {summary.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    {item.color && (
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: item.color }} />
                    )}
                    {item.label}
                  </dt>
                  <dd className="text-lg font-bold tabular-nums tracking-tight text-slate-900">{item.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <button
          type="button"
          onClick={() => setView((current) => (current === 'chart' ? 'table' : 'chart'))}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:border-brand-200 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/60"
          title={view === 'chart' ? 'View as table' : 'View as chart'}
          aria-label={view === 'chart' ? 'View as table' : 'View as chart'}
        >
          {view === 'chart' ? <Table2 className="h-3.5 w-3.5" /> : <BarChart3 className="h-3.5 w-3.5" />}
        </button>
      </div>
      {view === 'chart' ? (
        height === 'auto' ? (
          <div className="min-w-0">{children}</div>
        ) : (
          <div style={{ height }} className="min-w-0">
            <ChartViewport>{children}</ChartViewport>
          </div>
        )
      ) : (
        <div className="max-h-[280px] overflow-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-100 text-slate-700 font-semibold">
              <tr>
                {columns.map((column) => (
                  <th key={String(column.key)} className="px-2 py-2 font-semibold">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className="border-t border-slate-100">
                  {columns.map((column) => (
                    <td key={String(column.key)} className="px-2 py-2 text-slate-700">
                      {column.format ? column.format(row[column.key]) : String(row[column.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
