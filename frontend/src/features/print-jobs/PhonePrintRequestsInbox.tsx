import { useState } from 'react';
import { Printer, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { printJobUrl, type PrintJob, type PrintJobStatus } from './print-jobs.api';
import { usePrintJobActions, usePrintJobs } from './usePrintJobs';

const KIND = { PRICING_CARD: 'Price cards / بطاقات الأسعار', LABEL: 'Labels / ملصقات' } as const;
const when = (value: string) => new Date(value).toLocaleString('en-GB');
const FILTERS: { value: PrintJobStatus | 'ALL'; label: string }[] = [
  { value: 'WAITING', label: 'Waiting / بالانتظار' }, { value: 'PRINTED', label: 'Printed / مطبوع' },
  { value: 'DISMISSED', label: 'Dismissed / مرفوض' }, { value: 'ALL', label: 'All / الكل' },
];

/**
 * "Phone print requests": what staff asked the shop PC to print from their phones. One click opens the normal
 * pricing card or label page with the products, copies and template already chosen, and prints it there; that
 * page marks the request printed. Nothing prints by itself.
 */
export function PhonePrintRequestsInbox() {
  const [status, setStatus] = useState<PrintJobStatus | 'ALL'>('WAITING');
  const jobs = usePrintJobs(status);
  const actions = usePrintJobActions();
  const navigate = useNavigate();
  const [dismissing, setDismissing] = useState<PrintJob | null>(null);
  const [reason, setReason] = useState('');
  const dismiss = () => {
    if (!dismissing) return;
    actions.dismiss.mutate({ id: dismissing.id, reason: reason.trim() || undefined }, {
      onSuccess: () => { toast.success('Request dismissed / تم رفض الطلب'); setDismissing(null); setReason(''); },
      onError: () => toast.error('Could not dismiss the request / تعذّر رفض الطلب'),
    });
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Request status">
      {FILTERS.map((filter) => <button key={filter.value} type="button" role="tab" aria-selected={status === filter.value} onClick={() => setStatus(filter.value)}
        className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${status === filter.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{filter.label}</button>)}
    </div>
    {jobs.isLoading && <p className="p-6 text-center text-slate-500">Loading… / جارٍ التحميل…</p>}
    {jobs.isError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">Could not load the requests. / تعذّر تحميل الطلبات.</p>}
    {jobs.data && !jobs.data.length && <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-slate-500">No print requests. / لا توجد طلبات طباعة.</p>}
    <ul className="space-y-3">
      {(jobs.data ?? []).map((job) => <li key={job.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="print-request">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-slate-900">{KIND[job.kind]} · {job.items.length} product{job.items.length === 1 ? '' : 's'} × {job.copies}</p>
            <p className="text-sm text-slate-600">{job.requestedBy.fullName} · {job.branch.name} · {when(job.createdAt)}</p>
            {job.template && <p className="text-sm text-slate-600">Template: {job.template.name}</p>}
            {job.note && <p className="mt-1 text-sm text-slate-700">“{job.note}”</p>}
            {job.status === 'PRINTED' && <p className="text-sm text-emerald-700">Printed {job.printedAt ? when(job.printedAt) : ''}{job.printedBy ? ` by ${job.printedBy.fullName}` : ''}</p>}
            {job.status === 'DISMISSED' && <p className="text-sm text-slate-500">Dismissed {job.dismissedAt ? when(job.dismissedAt) : ''}{job.dismissedBy ? ` by ${job.dismissedBy.fullName}` : ''}{job.dismissReason ? ` — ${job.dismissReason}` : ''}</p>}
          </div>
          {job.status === 'WAITING' && <div className="flex gap-2">
            <button type="button" onClick={() => navigate(printJobUrl(job))} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white"><Printer className="h-4 w-4" /> Print / طباعة</button>
            <button type="button" onClick={() => setDismissing(job)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700"><X className="h-4 w-4" /> Dismiss / رفض</button>
          </div>}
        </div>
        <p className="mt-2 text-sm text-slate-600">{job.items.slice(0, 6).map((item) => item.name).join(' · ')}{job.items.length > 6 ? ` · +${job.items.length - 6}` : ''}</p>
      </li>)}
    </ul>
    {dismissing && <div role="dialog" aria-label="Dismiss request" className="rounded-xl border border-slate-300 bg-white p-4 shadow-lg">
      <p className="font-semibold">Dismiss this request? / رفض هذا الطلب؟</p>
      <label className="mt-2 block text-sm">Reason (optional) / السبب
        <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={dismiss} disabled={actions.dismiss.isPending} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white">Dismiss / رفض</button>
        <button type="button" onClick={() => { setDismissing(null); setReason(''); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Cancel / إلغاء</button>
      </div>
    </div>}
  </div>;
}
