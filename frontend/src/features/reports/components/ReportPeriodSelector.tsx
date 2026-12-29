import { collectionMonthQuery, currentBusinessMonth, monthLabel, shiftReportMonth } from '../../../../../shared/report-month';
import type { ReactNode } from 'react';
import { CalendarRange, RefreshCw } from 'lucide-react';
import { useBranchNames } from '../../accounting/ui';
import { FieldError } from '../../treasury/extras-page';
import { both } from '../report-labels';
import type { MonthlyReviewQuery, ReportsPeriodPreset } from '../types/monthly-review.types';

const presets: Array<{ value: Exclude<ReportsPeriodPreset, 'custom' | 'thisWeek' | 'today'>; en: string; ar: string }> = [
  { value: 'thisMonth', en: 'This month', ar: 'هذا الشهر' },
  { value: 'lastMonth', en: 'Last month', ar: 'الشهر الماضي' },
];

export function ReportPeriodSelector({
  value,
  onChange,
  onRefresh,
  isRefreshing,
  generatedAt,
  monthOnly = false,
  englishOnly = false,
  branch,
}: {
  value: MonthlyReviewQuery;
  onChange: (value: MonthlyReviewQuery) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  generatedAt?: string;
  monthOnly?: boolean;
  englishOnly?: boolean;
  /** The report's own branch choice, when the shop has more than one. */
  branch?: ReactNode;
}) {
  const month = value.from?.slice(0, 7) ?? currentBusinessMonth();
  const backwards = value.period === 'custom' && Boolean(value.from && value.to && value.from > value.to);
  const say = (en: string, ar: string) => both(en, ar, englishOnly);
  const input = `rounded-md border px-2 py-1.5 text-sm ${backwards ? 'border-red-400' : 'border-slate-300'}`;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <CalendarRange className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        {monthOnly ? <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous month" className={`${periodButton(false)} min-h-11 min-w-11`} onClick={() => onChange(collectionMonthQuery(shiftReportMonth(month, -1)))}>←</button>
          <span aria-live="polite" className="text-sm font-semibold">{monthLabel(month)}</span>
          <button type="button" aria-label="Next month" disabled={month >= currentBusinessMonth()} className={`${periodButton(false)} min-h-11 min-w-11 disabled:opacity-40`} onClick={() => onChange(collectionMonthQuery(shiftReportMonth(month, 1)))}>→</button>
        </div> : <>
        {presets.map((preset) => (
          <button
            key={preset.value}
            type="button"
            aria-pressed={value.period === preset.value}
            onClick={() => onChange({ period: preset.value })}
            className={periodButton(value.period === preset.value)}
          >
            {say(preset.en, preset.ar)}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={value.period === 'custom'}
          onClick={() => onChange({ period: 'custom', from: value.from, to: value.to })}
          className={periodButton(value.period === 'custom')}
        >
          {say('Custom', 'مخصص')}
        </button>
        {value.period === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Report from date"
              aria-invalid={backwards}
              type="date"
              value={value.from ?? ''}
              onChange={(event) => onChange({ ...value, from: event.target.value })}
              className={input}
            />
            <span className="text-xs text-slate-500">{say('to', 'إلى')}</span>
            <input
              aria-label="Report to date"
              aria-invalid={backwards}
              type="date"
              value={value.to ?? ''}
              onChange={(event) => onChange({ ...value, to: event.target.value })}
              className={input}
            />
            {backwards && <FieldError message={say('“From” is after “To”.', 'تاريخ البداية بعد النهاية.')} />}
          </div>
        )}
        </>}
        {branch}
      </div>
      <div className="flex items-center gap-3">
        {generatedAt && (
          <span className="text-[11px] text-slate-500">
            {say('Updated', 'حُدّث')} <bdi dir="ltr">{new Date(generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</bdi>
          </span>
        )}
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-60"
          aria-label="Refresh report"
          title={say('Refresh report', 'تحديث التقرير')}
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </div>
  );
}

/** Empty follows the branch chosen at the top of the app. */
export function ReportBranchSelect({ value, onChange, englishOnly = false }: { value?: string; onChange: (branchId: string) => void; englishOnly?: boolean }) {
  const branches = useBranchNames();
  if (branches.failed) return branches.failed;
  if (branches.list.length < 2 && !value) return null;
  return (
    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
      {both('Branch', 'الفرع', englishOnly)}
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value)}
        className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium text-slate-800">
        <option value="">{both('As chosen at the top', 'حسب الاختيار أعلاه', englishOnly)}</option>
        {branches.list.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  );
}

function periodButton(active: boolean) {
  return `rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
    active ? 'bg-brand-100 text-brand-800 ring-1 ring-inset ring-brand-600/30' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
  }`;
}
