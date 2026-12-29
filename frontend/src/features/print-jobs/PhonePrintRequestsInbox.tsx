import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { Table, type Column } from '../../components/ui/Table';
import { titleColumn } from '../../components/ui/title-column';
import { ReadProblem, useListAddress } from '../treasury/extras-page';
import { countText, DismissRequest, KIND, StatusBadge, when } from './print-job-parts';
import { printJobUrl, type PrintJob, type PrintJobStatus } from './print-jobs.api';
import { usePrintJobs } from './usePrintJobs';

const FILTERS: { value: PrintJobStatus | 'ALL'; label: string; empty: string }[] = [
  { value: 'WAITING', label: 'Waiting / بالانتظار', empty: 'No print requests waiting. Staff send them from the phone app. / لا توجد طلبات بالانتظار.' },
  { value: 'PRINTED', label: 'Printed / مطبوع', empty: 'No printed requests yet. / لا توجد طلبات مطبوعة.' },
  { value: 'DISMISSED', label: 'Dismissed / مرفوض', empty: 'No dismissed requests. / لا توجد طلبات مرفوضة.' },
  { value: 'ALL', label: 'All / الكل', empty: 'No print requests yet. / لا توجد طلبات طباعة.' },
];
const firstName = (job: PrintJob) => job.items[0]?.name ?? '—';
/** Who finished the request and when, under its status. */
const finished = (job: PrintJob) => job.status === 'PRINTED' ? { at: job.printedAt, by: job.printedBy?.fullName }
  : job.status === 'DISMISSED' ? { at: job.dismissedAt, by: job.dismissedBy?.fullName } : null;

/**
 * "Phone print requests": what staff asked the shop PC to print from their phones. One click opens the normal
 * pricing card or label page with the products, copies and template already chosen, and prints it there; that
 * page marks the request printed. Nothing prints by itself.
 */
export function PhonePrintRequestsInbox() {
  const { params, page, pageSize, set } = useListAddress();
  const filter = FILTERS.find((item) => item.value === params.get('status')) ?? FILTERS[0]!;
  const jobs = usePrintJobs(filter.value, page, pageSize);
  const navigate = useNavigate();
  const { search } = useLocation();
  const [dismissing, setDismissing] = useState<PrintJob | null>(null);
  const items = jobs.data?.items;
  const total = jobs.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // A page past the end (the list got shorter) shows the last page, never an empty list.
  useEffect(() => {
    if (items && !items.length && total && page > totalPages) set({ page: String(totalPages) });
  }, [items, total, page, totalPages, set]);

  const state = { from: search };
  const open = (job: PrintJob) => navigate(`/print-requests/${job.id}`, { state });
  const columns: Column<PrintJob>[] = [
    titleColumn<PrintJob>({
      header: 'Request / الطلب', text: firstName,
      name: (job) => <span className="user-text font-semibold text-slate-900" dir="auto">{firstName(job)}</span>,
      note: (job) => <span className="user-text block text-slate-500">{job.items.length > 1 && <span className="block"><bdi>+{job.items.length - 1} more / المزيد</bdi></span>}<bdi>{KIND[job.kind]}</bdi> · <bdi dir="ltr">{countText(job)}</bdi>{job.template ? ` · ${job.template.name}` : ''}{job.note ? <span dir="auto"> · “{job.note}”</span> : null}</span>,
    }),
    { header: 'Asked by / طلبها', accessor: (job) => <>{job.requestedBy.fullName}<span className="block text-slate-500">{job.branch.name} · {when(job.createdAt)}</span></> },
    { header: 'Status / الحالة', accessor: (job) => {
      const done = finished(job);
      return <><StatusBadge status={job.status} />{done && <span className="block text-slate-500">{done.by && <bdi className="block">{done.by}</bdi>}{done.at && <bdi className="block">{when(done.at)}</bdi>}</span>}</>;
    } },
    { header: '', accessor: (job) => job.status === 'WAITING' && (
      <Button variant="secondary" size="sm" icon={<Printer />} className="no-print whitespace-nowrap"
        onClick={(event) => { event.stopPropagation(); navigate(printJobUrl(job), { state }); }}>Print / طباعة</Button>
    ) },
  ];

  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Request status">
      {FILTERS.map((item) => <button key={item.value} type="button" role="tab" aria-selected={filter.value === item.value} onClick={() => set({ status: item.value === 'WAITING' ? '' : item.value })}
        className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${filter.value === item.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{item.label}</button>)}
    </div>
    {jobs.isLoading && <p role="status" className="p-6 text-center text-slate-500">Loading… / جارٍ التحميل…</p>}
    {jobs.isError && (jobs.data
      ? <RefreshFailed onRetry={() => { void jobs.refetch(); }} />
      : <ReadProblem error={jobs.error} retry={() => { void jobs.refetch(); }} />)}
    {items && !total && <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-slate-500">{filter.empty}</p>}
    {items && items.length > 0 && <>
      <Table data={items} columns={columns} keyExtractor={(job) => job.id} onRowClick={open}
        rowActionsLabel={(job) => `Actions for ${job.requestedBy.fullName}, ${when(job.createdAt)}`}
        rowActions={(job) => [
          { label: 'Open / فتح', onSelect: () => open(job) },
          ...(job.status === 'WAITING' ? [{ label: 'Dismiss / رفض', onSelect: () => setDismissing(job), tone: 'danger' as const }] : []),
        ]} />
      <Pagination currentPage={page} totalPages={totalPages} pageSize={pageSize}
        onPageChange={(next) => set({ page: String(next) })} onPageSizeChange={(size) => set({ pageSize: String(size) })} />
    </>}
    {dismissing && <DismissRequest job={dismissing} onClose={() => setDismissing(null)} />}
  </div>;
}
