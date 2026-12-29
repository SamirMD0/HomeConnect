import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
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
export function usePrintJobRun(options: {
  ready: boolean; print: () => Promise<PrintResult>; direct: boolean;
  /** Why the page cannot print yet; replaces "Getting ready". */
  blocked?: string; englishOnly?: boolean;
}) {
  const [params] = useSearchParams();
  const jobId = params.get('printJob');
  const job = usePrintJob(jobId);
  const actions = usePrintJobActions();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '';
  const list = `/print-requests${from}`;
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState('');
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const started = useRef(false);
  // A remembered "waiting" may be out of date: only an answer read for this visit may start a print.
  const status = job.isFetchedAfterMount ? job.data?.status : undefined;
  const say = (english: string, arabic: string) => options.englishOnly ? english : `${english} / ${arabic}`;

  const mark = () => {
    if (!jobId) return;
    setPhase('marking');
    setProblem('');
    actions.markPrinted.mutate(jobId, {
      onSuccess: () => { setPhase('done'); toast.success(say('Request marked printed', 'تم تسجيل الطلب كمطبوع')); navigate(list, { replace: true }); },
      onError: (error) => {
        setPhase('asking');
        const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } }).response;
        const refused = response?.status !== undefined && response.status < 500 ? response.data?.error?.message : undefined;
        setProblem(refused ?? say('No answer from the server. Press Mark as printed to try again; it is never counted twice.', 'لم يصل رد من الخادم، أعد المحاولة.'));
        if (refused) void job.refetch();
      },
    });
  };
  useEffect(() => {
    if (!jobId || status !== 'WAITING' || !options.ready || phase !== 'idle' || started.current) return;
    started.current = true;
    setPhase('printing');
    void latest.current.print().then((result) => {
      if (result.error || !result.printed) { setPhase('failed'); return; }
      if (latest.current.direct) mark(); else setPhase('asking');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, status, options.ready, phase]);

  const again = () => { started.current = false; setProblem(''); setPhase('idle'); };
  const link = <Link to={list} className="font-semibold underline">{say('Back to print requests', 'العودة إلى الطلبات')}</Link>;

  let banner: ReactNode = null;
  if (jobId && job.isError && !job.data) {
    const gone = (job.error as { response?: { status?: number } } | null)?.response?.status === 404;
    banner = <div role="alert" className="no-print flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      <span>{gone ? say('This print request was not found.', 'لم يُعثر على طلب الطباعة.') : say('Could not read the print request.', 'تعذّر قراءة طلب الطباعة.')}</span>
      {!gone && <button type="button" onClick={() => { void job.refetch(); }} className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold">{say('Retry', 'إعادة المحاولة')}</button>}
      {link}
    </div>;
  } else if (jobId && job.data) {
    if (status && status !== 'WAITING') {
      const by = status === 'PRINTED' ? job.data.printedBy?.fullName : job.data.dismissedBy?.fullName;
      banner = <p role="status" className="no-print flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
        <span>{status === 'PRINTED' ? say('This request is already printed', 'هذا الطلب مطبوع مسبقًا') : say('This request is already dismissed', 'هذا الطلب مرفوض مسبقًا')}{by ? ` (${by})` : ''}.</span>
        {link}
      </p>;
    } else banner = <div role="status" className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm">
      <span>Phone print request from {job.data.requestedBy.fullName}: {job.data.items.length} product{job.data.items.length === 1 ? '' : 's'} × {job.data.copies}.
        {phase === 'idle' && ` ${options.blocked ?? say('Getting ready…', 'جارٍ التحضير…')}`}
        {phase === 'printing' && ` ${say('Printing…', 'جارٍ الطباعة…')}`}
        {phase === 'failed' && ` ${say('Printing did not finish.', 'لم تكتمل الطباعة.')}`}</span>
      {problem && <span role="alert" className="basis-full text-red-700">{problem}</span>}
      {(phase === 'asking' || phase === 'marking' || phase === 'failed') && <span className="flex flex-wrap gap-2">
        {phase !== 'failed' && <button type="button" disabled={phase === 'marking'} onClick={mark} className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">{say('Mark as printed', 'تم الطباعة')}</button>}
        <button type="button" disabled={phase === 'marking'} onClick={again} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50">{phase === 'failed' ? say('Try again', 'أعد المحاولة') : say('Print again', 'اطبع مجدداً')}</button>
      </span>}
    </div>;
  }
  return { jobId, banner };
}
