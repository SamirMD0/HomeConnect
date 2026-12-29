import { formatMoney } from '../../customer-financial/utils/financial-format';
import type { ReportRow } from '../types/report-rows.types';
import { rowKey, rowLayout, summariesFor, type ReportColumn, type ReportSummaryItem } from './report-columns';
import type { ReportSlice } from '../types/report-rows.types';
import { reportArabic } from '../report-labels';

/**
 * The report body: totals first, then the full table.
 *
 * Sized to be read as a document rather than glanced at in a dashboard card —
 * larger type, taller rows, a header that stays put while scrolling, and no
 * artificial width cap. Wide reports scroll inside their own container so the
 * page itself never scrolls sideways.
 */
export function ReportTotals({ items, bilingual = false }: { items: ReportSummaryItem[]; bilingual?: boolean }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Report totals" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
          {bilingual && reportArabic[item.label] && <p lang="ar" dir="rtl" className="mt-1 text-start text-xs text-slate-600">{reportArabic[item.label]}</p>}
          <strong className="mt-2 block text-2xl text-slate-900">
            <bdi>{item.value === '—' ? '—' : item.money ? formatMoney(item.value) : item.value}</bdi>
          </strong>
        </div>
      ))}
    </section>
  );
}

export function ReportDataTable({ slice, rows, total = rows.length, bilingual = false }: { slice: ReportSlice; rows: ReportRow[]; total?: number; bilingual?: boolean }) {
  const { names, figures } = rowLayout(slice);
  const twoLines = names.length > 0;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600" role="region" aria-label="Report rows / صفوف التقرير" tabIndex={0}>
        <table className="w-full text-start text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-xs text-slate-700 font-semibold">
            {twoLines && (
              <tr>
                <th scope="colgroup" colSpan={figures.length} className="px-3 pt-3 text-start font-semibold">
                  <span className="flex flex-wrap gap-x-5 gap-y-1">
                    {names.map((column) => <span key={column.label}><Heading label={column.label} bilingual={bilingual} inline /></span>)}
                  </span>
                </th>
              </tr>
            )}
            <tr>
              {figures.map((column) => (
                <th key={column.label} scope="col" className={`whitespace-nowrap px-3 py-3 font-semibold print:whitespace-normal ${alignment(column)}`}>
                  <Heading label={column.label} bilingual={bilingual} />
                </th>
              ))}
            </tr>
          </thead>
          {/* One group per record: its name on the first line, its figures under it, read as one row. */}
          {rows.map((row, index) => (
            <tbody key={rowKey(row, index)} className={`break-inside-avoid border-t border-slate-200 ${index % 2 ? 'bg-slate-50/60' : 'bg-white'}`}>
              {twoLines && (
                <tr className="print:break-after-avoid">
                  <td colSpan={figures.length} className="px-3 pt-3 text-slate-700">
                    <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                      {names.map((column, position) => {
                        if (position && column.isEmpty?.(row)) return null;
                        return <span key={column.label} className={position ? 'text-xs text-slate-600' : 'font-semibold text-slate-900'}>{column.render(row, bilingual)}</span>;
                      })}
                    </span>
                  </td>
                </tr>
              )}
              <tr className="align-top">
                {figures.map((column) => (
                  <td key={column.label} className={`px-3 text-slate-700 ${twoLines ? 'pb-3 pt-1.5' : 'py-3.5'} ${column.wraps ? 'min-w-40' : 'whitespace-nowrap print:whitespace-normal'} ${alignment(column)}`}>
                    {column.numeric ? <bdi>{column.render(row, bilingual)}</bdi> : column.render(row, bilingual)}
                  </td>
                ))}
              </tr>
            </tbody>
          ))}
        </table>
      </div>
      <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
        {total} row{total === 1 ? '' : 's'}{bilingual && <> / <span lang="ar" dir="rtl">{total} سطر</span></>}
      </p>
    </section>
  );
}

function Heading({ label, bilingual, inline = false }: { label: string; bilingual: boolean; inline?: boolean }) {
  const arabic = bilingual ? reportArabic[label] : undefined;
  return (
    <>
      {label}
      {arabic && <>{inline && ' / '}<span lang="ar" className={inline ? 'font-normal' : 'mt-1 block font-normal'}><bdi dir="rtl">{arabic}</bdi></span></>}
    </>
  );
}

export { summariesFor };

function alignment(column: ReportColumn) {
  return column.numeric ? 'text-end' : 'text-start';
}
