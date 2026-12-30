import React, { useEffect, useState } from 'react';
import { Plus, Search, Wrench, X } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ServiceDashboardCards } from '../../features/service/components/ServiceDashboardCards';
import { ServiceJobsTable } from '../../features/service/components/ServiceJobsTable';
import { useServiceJobs } from '../../features/service/hooks/useServiceJobs';
import {
  ServiceJobFilters,
  ServiceRequestType,
  WarrantyStatus,
} from '../../features/service/types/service.types';
import { REQUEST_TYPE_LABELS, STATUS_LABELS, WARRANTY_LABELS } from '../../features/service/utils/service-labels';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';
import { useCreateGuard } from '../../features/branches/scope/branch-ui';
import { ReadProblem, useListAddress } from '../../features/treasury/extras-page';
import { formatBusinessDate } from '../../features/customer-financial/utils/financial-format';
import { Button, buttonClasses } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { controlClasses } from '../../components/ui/Input';

const PAGE_SIZE = 25;
const STATUS_GROUPS: Record<string, string> = { CLOSED: 'All closed', 'OPEN,CLOSED': 'All jobs' };
const SORTS: Record<string, string> = {
  createdDesc: 'Newest first', createdAsc: 'Oldest first (longest waiting)', statusAsc: 'Status', customerAsc: 'Customer',
};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A day that exists: 2026-02-31 is not one. */
const day = (value: string | null) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : '';
};
/** An address can be typed or be old: anything the server would refuse is left out. */
const known = (value: string | null, among: object) => (value && Object.prototype.hasOwnProperty.call(among, value) ? value : '');

export const ServiceJobsPage: React.FC = () => {
  const { params, page, set } = useListAddress();
  const location = useLocation();
  const navigate = useNavigate();
  const createGuard = useCreateGuard();

  const status = known(params.get('status'), { ...STATUS_LABELS, ...STATUS_GROUPS, OPEN: '' });
  const requestType = known(params.get('requestType'), REQUEST_TYPE_LABELS) as ServiceRequestType | '';
  const warranty = known(params.get('warrantyStatus'), WARRANTY_LABELS) as WarrantyStatus | '';
  const sort = (known(params.get('sort'), SORTS) || 'createdDesc') as NonNullable<ServiceJobFilters['sort']>;
  const customerId = ID.test(params.get('customerId') ?? '') ? params.get('customerId')! : '';
  const dateFrom = day(params.get('dateFrom'));
  const dateTo = day(params.get('dateTo'));
  const search = (params.get('search') ?? '').slice(0, 200);
  const includeDelivered = params.get('includeDelivered') === 'true';

  const filters: ServiceJobFilters = {
    search: search || undefined,
    status: status ? [status] : undefined,
    includeDelivered,
    requestType: requestType ? [requestType] : undefined,
    warrantyStatus: warranty ? [warranty] : undefined,
    customerId: customerId || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    sort,
    page,
    pageSize: PAGE_SIZE,
  };
  const jobs = useServiceJobs(filters);

  // The box is typed into freely; the address (and the server) follow once typing pauses.
  const [term, setTerm] = useState(search);
  const [seen, setSeen] = useState(search);
  if (seen !== search) {
    setSeen(search);
    if (search !== term.trim()) setTerm(search);
  }
  useEffect(() => {
    if (term.trim() === search) return undefined;
    const timer = setTimeout(() => set({ search: term.trim() }), 300);
    return () => clearTimeout(timer);
  }, [term, search, set]);

  // A page past the end (an old link, or jobs closed meanwhile) shows the last page.
  const totalPages = jobs.data?.pagination.totalPages;
  useEffect(() => {
    if (jobs.isPlaceholderData || totalPages === undefined) return;
    if (page > Math.max(1, totalPages)) set({ page: String(Math.max(1, totalPages)) });
  }, [page, totalPages, jobs.isPlaceholderData, set]);

  // The dashboard's old "add repair" address.
  if (params.get('action') === 'add') return <Navigate to="/service/new" replace />;

  const from = { from: location.search };
  const filtered = Boolean(search || status || requestType || warranty || customerId || dateFrom || dateTo || includeDelivered);
  const rows = jobs.data?.items ?? [];
  const chips = [
    customerId && { key: 'customerId', label: `Customer: ${rows[0]?.customer.name ?? 'one customer'}` },
    dateFrom && { key: 'dateFrom', label: `Received from ${formatBusinessDate(dateFrom)}` },
    dateTo && { key: 'dateTo', label: `Received up to ${formatBusinessDate(dateTo)}` },
  ].filter(Boolean) as { key: string; label: string }[];
  const newLabel = englishLabel(businessLabels.service.newJob);
  const control = controlClasses(false, 'min-w-0');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Service & warranty repairs"
        description="Broken products brought in for repair, from drop-off to return. Click a card to see those jobs."
        icon={<Wrench />}
        actions={createGuard.blocked
          ? <Button icon={<Plus />} disabled title={createGuard.reason}>{newLabel}</Button>
          : <Link to="/service/new" state={from} className={buttonClasses()}><Plus aria-hidden="true" className="size-4" />{newLabel}</Link>}
      />
      {createGuard.blocked && <p className="text-end text-xs text-slate-500">{createGuard.reason}</p>}

      <ServiceDashboardCards compact />

      <Card dense className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="relative col-span-2 min-w-0 lg:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input value={term} maxLength={200} dir="auto" onChange={(event) => setTerm(event.target.value)}
              placeholder="Search job no., customer, phone or product" aria-label="Search service jobs"
              className={controlClasses(false, 'pl-9')} />
          </div>
          <select value={status === 'OPEN' ? '' : status} onChange={(event) => set({ status: event.target.value })} aria-label="Filter by service status" className={control}>
            <option value="">Open jobs</option>
            {Object.entries(STATUS_GROUPS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select value={requestType} onChange={(event) => set({ requestType: event.target.value })} aria-label="Filter by request type" className={control}>
            <option value="">Any service type</option>
            {Object.entries(REQUEST_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select value={warranty} onChange={(event) => set({ warrantyStatus: event.target.value })} aria-label="Filter by warranty" className={control}>
            <option value="">Any warranty</option>
            {Object.entries(WARRANTY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select value={sort} onChange={(event) => set({ sort: event.target.value })} aria-label="Sort service jobs" className={control}>
            {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((chip) => (
              <Button key={chip.key} variant="secondary" size="sm" icon={<X />} iconPosition="right" aria-label={`Remove filter: ${chip.label}`} onClick={() => set({ [chip.key]: '' })}>
                <bdi dir="auto">{chip.label}</bdi>
              </Button>
            ))}
            {filtered && <Button variant="link" onClick={() => { setTerm(''); navigate('/service', { replace: true }); }}>Clear filters</Button>}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={includeDelivered} onChange={(event) => set({ includeDelivered: event.target.checked ? 'true' : '' })} className="h-3.5 w-3.5 accent-brand-600" />
            <span>Include returned jobs</span>
          </label>
        </div>
      </Card>

      {jobs.isError && jobs.data && <RefreshFailed englishOnly onRetry={() => void jobs.refetch()} />}
      {jobs.isLoading ? (
        <p role="status" className="p-12 text-center text-sm text-slate-500">Loading service jobs...</p>
      ) : !jobs.data ? (
        <ReadProblem englishOnly error={jobs.error} retry={() => void jobs.refetch()} />
      ) : rows.length ? (
        <>
          <ServiceJobsTable
            jobs={rows}
            onOpen={(job) => navigate(`/service/${job.id}`, { state: from })}
            onCustomer={(job) => navigate(`/customers/${job.customer.id}`)}
          />
          <p className="px-1 text-sm text-slate-600">{jobs.data.pagination.totalItems} {jobs.data.pagination.totalItems === 1 ? 'job' : 'jobs'}</p>
          <Pagination currentPage={page} totalPages={jobs.data.pagination.totalPages} onPageChange={(next) => set({ page: String(next) })} />
        </>
      ) : (
        <Card className="text-center">
          <Wrench className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-slate-700">{filtered ? 'No service jobs match these filters.' : 'No open repairs. Use New Service Job when a product is brought in.'}</p>
        </Card>
      )}
    </div>
  );
};
