import React from 'react';
import { Building2, CircleAlert, Clock3, PackageCheck, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useServiceSummary } from '../hooks/useServiceJobs';
import { SERVICE_JOB_OVERDUE_DAYS } from '../utils/service-age';

/** Jobs received on or before this day have waited long enough to be overdue. */
function overdueUpTo(now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - SERVICE_JOB_OVERDUE_DAYS);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

/** Quick counts of jobs that need action. `compact` drops the heading for use on the service page itself. */
export const ServiceDashboardCards: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const summary = useServiceSummary();
  const cards = [
    ['At service centre', summary.data?.atSupplier, 'status=SENT_TO_COMPANY', Building2, 'text-amber-700 bg-amber-50'],
    ['Waiting for part', summary.data?.waitingForPart, 'status=WAITING_FOR_PART', Clock3, 'text-amber-700 bg-amber-50'],
    ['Awaiting customer', summary.data?.awaitingCustomer, 'status=WAITING_CUSTOMER_APPROVAL', Wrench, 'text-amber-700 bg-amber-50'],
    ['Ready for pickup', summary.data?.readyForPickup, 'status=READY_FOR_PICKUP', PackageCheck, 'text-brand-700 bg-brand-50'],
    ['Overdue 30+ days', summary.data?.overdue, `status=OPEN&dateTo=${overdueUpTo()}`, CircleAlert, 'text-red-700 bg-red-50'],
  ] as const;
  const failed = summary.isError;
  return (
    <section className="space-y-2">
      {!compact && <div className="flex items-center justify-between"><h2 className="text-lg font-semibold text-slate-900">Service overview</h2><Link to="/service" className="text-sm font-medium text-brand-700">View service jobs</Link></div>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map(([label, value, query, Icon, style]) => (
          <Link key={label} to={`/service?${query}`} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition hover:border-brand-300">
            <span className={`inline-flex shrink-0 rounded-lg p-2 ${style}`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
            <span className="min-w-0">
              <span className="block text-xl font-bold leading-6 text-slate-900">{summary.isLoading ? '…' : value ?? '—'}</span>
              <span className="block text-xs text-slate-600">{label}</span>
            </span>
          </Link>
        ))}
      </div>
      {failed && (
        <p role="alert" className="text-sm text-amber-700">
          {summary.data ? 'These counts could not be refreshed and may be old.' : 'The counts could not be loaded.'}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void summary.refetch()}>Retry counts</button>
        </p>
      )}
    </section>
  );
};
