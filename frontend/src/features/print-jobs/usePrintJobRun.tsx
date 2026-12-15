import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePrintJob, usePrintJobActions } from './usePrintJobs';

export interface PrintResult { printed: boolean; error?: string }
type Phase = 'idle' | 'printing' | 'asking' | 'marking' | 'done' | 'failed';

/** Copies asked for in the URL, kept to what a request may carry (1 to 20). */
export function copiesFromParams(raw: string | null): number {
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) && value >= 1 ? Math.min(value, 20) : 1;
}

/**
 * Lets the normal card or label page print a phone request (`?printJob=<id>`). Once the page is ready the print
 * starts (the user already pressed Print in the inbox), then the request is marked printed. A print that went
 * straight to the label printer is known to have worked and is marked at once; one that went through the
 * browser's print dialog cannot be known, so the user confirms it.
 */
export function usePrintJobRun(options: { ready: boolean; print: () => Promise<PrintResult>; direct: boolean }) {
  const [params] = useSearchParams();
  const jobId = params.get('printJob');
  const job = usePrintJob(jobId);
  const actions = usePrintJobActions();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('idle');
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const status = job.data?.status;

  const mark = () => {
    if (!jobId) return;
    setPhase('marking');
    actions.markPrinted.mutate(jobId, {
      onSuccess: () => { setPhase('done'); toast.success('Request marked printed / تم تسجيل الطلب كمطبوع'); navigate('/print-requests'); },
      onError: () => { setPhase('asking'); toast.error('Could not mark the request printed / تعذّر تسجيل الطلب'); },
    });
  };
  useEffect(() => {
    if (!jobId || status !== 'WAITING' || !options.ready || phase !== 'idle') return;
    setPhase('printing');
    void latest.current.print().then((result) => {
      if (result.error || !result.printed) { setPhase('failed'); return; }
      if (latest.current.direct) mark(); else setPhase('asking');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, status, options.ready, phase]);

  let banner: ReactNode = null;
  if (jobId && job.isError) banner = <p role="alert" className="no-print rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">This print request was not found. / لم يُعثر على طلب الطباعة.</p>;
  else if (jobId && job.data) {
    if (status !== 'WAITING') banner = <p role="status" className="no-print rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">This request is already {status === 'PRINTED' ? 'printed' : 'dismissed'}. / هذا الطلب {status === 'PRINTED' ? 'مطبوع' : 'مرفوض'} مسبقًا.</p>;
    else banner = <div role="status" className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm">
      <span>Phone print request from {job.data.requestedBy.fullName}: {job.data.items.length} product{job.data.items.length === 1 ? '' : 's'} × {job.data.copies}.
        {phase === 'idle' && ' Getting ready… / جارٍ التحضير…'}{phase === 'printing' && ' Printing… / جارٍ الطباعة…'}{phase === 'failed' && ' Printing did not finish. / لم تكتمل الطباعة.'}</span>
      {(phase === 'asking' || phase === 'marking' || phase === 'failed') && <span className="flex gap-2">
        {phase !== 'failed' && <button type="button" disabled={phase === 'marking'} onClick={mark} className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white">Mark as printed / تم الطباعة</button>}
        <button type="button" onClick={() => { setPhase('idle'); }} className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold">{phase === 'failed' ? 'Try again / أعد المحاولة' : 'Not yet / ليس بعد'}</button>
      </span>}
    </div>;
  }
  return { jobId, banner };
}
