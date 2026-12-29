import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Money, tableClass } from '../../treasury/TreasuryUI';
import { treasuryDate } from '../../treasury/treasury-format';
import type { ManagementProfitLine, ReportRowsEnvelope } from '../types/report-rows.types';

export function ManagementProfitReport({
  data,
  from,
  to,
}: {
  data: ReportRowsEnvelope['data'];
  from: string;
  to: string;
}) {
  const [params, setParams] = useSearchParams(),
    selected = params.get('line'),
    category = params.get('category');
  const lines = data.rows.filter(
    (row): row is ManagementProfitLine => 'key' in row && 'amountUsd' in row
  );
  const details = (data.details ?? [])
    .filter((row) =>
      selected === 'netProfit'
        ? !['ownerWithdrawals', 'capitalIn'].includes(row.line)
        : row.line === selected
    )
    .filter((row) => !category || row.categoryId === category);
  // A branch chosen for this report stays chosen on the report it opens.
  const branch = params.get('branch');
  const inBranch = (route: string) => (branch ? `${route}&branch=${encodeURIComponent(branch)}` : route);
  const profitLink = inBranch(`/reports/profit?period=custom&from=${from}&to=${to}`);
  function open(route: string) {
    const query = new URLSearchParams(route);
    const next = new URLSearchParams(params);
    next.delete('line');
    next.delete('category');
    for (const [key, value] of query) next.set(key, value);
    setParams(next, { replace: true });
  }
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-brand-200 bg-brand-50 p-4 text-brand-900">
        <p className="font-semibold">
          {data.label ?? 'Management report — not the official accounts'}
        </p>
        <p className="mt-1 text-sm" lang="ar" dir="rtl">
          {data.labelAr ?? 'تقرير إداري — ليس الحسابات الرسمية'}
        </p>
        <p className="mt-3 text-xs leading-5">
          Sales and COGS use the existing ex-VAT saved-cost profit report. Owner movements stay
          below net profit. / المبيعات والتكلفة حسب تقرير الربح الحالي دون الضريبة وبالتكلفة
          المحفوظة. حركات المالك منفصلة أسفل صافي الربح.
        </p>
      </div>
      <div
        className="overflow-x-auto rounded-xl border border-slate-200 bg-white"
        role="region"
        aria-label="Profit and loss lines / بنود الربح والخسارة"
        tabIndex={0}
      >
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Line / البند</th>
              <th className="!text-end">USD / دولار</th>
              <th className="print:hidden">Details / التفاصيل</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((row) => (
              <tr
                key={row.key}
                className={
                  row.key === 'netProfit' ? 'bg-emerald-50' : row.belowProfit ? 'bg-slate-50' : ''
                }
              >
                <td>
                  <p className={row.key === 'netProfit' ? 'text-base font-bold' : 'font-semibold'}>
                    {row.label}
                  </p>
                  <p className="mt-1 text-sm text-slate-600" dir="rtl" lang="ar">
                    {row.labelAr}
                  </p>
                  {row.belowProfit && (
                    <p className="mt-1 text-xs text-slate-500">
                      Owner cash movement / حركة نقدية للمالك
                    </p>
                  )}
                  {row.estimated && (
                    <p className="mt-2 inline-block rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
                      Includes estimated costs / يتضمن تكاليف تقديرية
                    </p>
                  )}
                </td>
                <td className="text-end">
                  <Money
                    value={row.amountUsd}
                    currency="USD"
                    className={row.key === 'netProfit' ? 'text-xl text-emerald-900' : ''}
                  />
                </td>
                <td className="print:hidden">
                  {row.detailRoute.startsWith('/') ? (
                    <Link
                      to={profitLink}
                      className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline"
                    >
                      View detail / عرض التفاصيل
                    </Link>
                  ) : (
                    <Button size="lg" variant="ghost" onClick={() => open(row.detailRoute)}>
                      View detail / عرض التفاصيل
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <section
          id="management-profit-details"
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Source details / تفاصيل المصادر</h2>
            <Button
              variant="ghost"
              size="lg"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete('line');
                next.delete('category');
                setParams(next, { replace: true });
              }}
            >
              Close details / إغلاق التفاصيل
            </Button>
          </div>
          {selected === 'netProfit' && (
            <Link
              to={profitLink}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
            >
              Sales & saved COGS / المبيعات والتكلفة المحفوظة
            </Link>
          )}
          {!details.length ? (
            <p className="py-4 text-sm text-slate-600">
              No entries for this line in the selected period / لا توجد حركات لهذا البند خلال الفترة
              المختارة
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {details.map((row, index) => (
                <li
                  key={`${row.id}:${row.line}:${index}`}
                  className="flex flex-wrap items-start justify-between gap-3 py-4"
                >
                  <div>
                    <Link
                      to={row.route.startsWith('/reports/') ? inBranch(row.route) : row.route}
                      className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline"
                      dir="auto"
                    >
                      {row.label}
                    </Link>
                    <p className="text-xs text-slate-600">
                      <bdi>{treasuryDate(row.date)}</bdi>
                      {row.estimated ? ' · Estimated / تقديري' : ''}
                    </p>
                  </div>
                  <Money value={row.amountUsd} currency="USD" />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="text-xs leading-5 text-slate-500">
        Exchange differences use saved allocations and currency exchanges. Historical allocations
        without an FX snapshot are excluded. / تعتمد فروقات الصرف على الاستعمالات المحفوظة وعمليات
        صرف العملات. تُستثنى الحركات التاريخية التي ليس لها فرق صرف محفوظ.
      </p>
    </div>
  );
}
