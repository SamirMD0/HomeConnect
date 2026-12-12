import { Link } from 'react-router-dom';
import { useTreasuryQuery } from './hooks';
import type { Badges } from './types';

/** Mounted only for admins; treasury permissions also protect the response. */
export function ChequeAlerts() {
  const query = useTreasuryQuery<Badges>('badges');
  if (query.isPending)
    return (
      <p role="status" className="text-sm text-slate-500">
        Checking cheque dates / مراجعة مواعيد الشيكات…
      </p>
    );
  if (query.isError)
    return (
      <p role="alert" className="text-sm text-slate-600">
        Cheque dates unavailable / تعذّرت مراجعة الشيكات.{' '}
        <button className="underline" onClick={() => void query.refetch()}>
          Retry / إعادة المحاولة
        </button>
      </p>
    );
  const rows = [
    {
      view: 'DUE_WEEK',
      count: query.data?.chequesDueSoon ?? 0,
      label: 'Cheques due in the next 7 days / شيكات تستحق خلال ٧ أيام',
    },
    {
      view: 'OVERDUE',
      count: query.data?.chequesOverdue ?? 0,
      label: 'Overdue cheques / شيكات متأخرة',
    },
  ].filter((row) => row.count > 0);
  return rows.length ? (
    <nav aria-label="Cheque alerts / تنبيهات الشيكات" className="flex flex-wrap gap-3">
      {rows.map((row) => (
        <Link
          key={row.view}
          to={`/treasury/cheques?view=${row.view}`}
          className="inline-flex min-h-11 items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950"
        >
          <span className="rounded-md bg-white px-2 py-1 tabular-nums">{row.count}</span>
          {row.label}
        </Link>
      ))}
    </nav>
  ) : null;
}
