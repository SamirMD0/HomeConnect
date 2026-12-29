import { Landmark } from 'lucide-react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader';
import { useAuth } from '../../hooks/useAuth';
import { cn } from '../../lib/cn';
import '../reports/print.css';
import { EntryPage, ManualJournalPanel, ReversePage } from './JournalPages';
import { OpeningPage, SetupPanel } from './OpeningPanel';
import { MonthActionPage, PeriodsPanel } from './PeriodsPanel';
import { BalanceSheetPanel, JournalPanel, LedgerPanel, ProfitLossPanel, ReconciliationPanel, StatementsPanel, TrialBalancePanel } from './ReportsPanels';
import { ReviewPage } from './ReviewPage';
import { useAccountingQuery } from './api';
import { Loaded, Notice, useBackHere, Verdict } from './ui';

const views = [
  { id: 'reconciliation', en: 'Reconciliation', ar: 'المطابقة', render: () => <ReconciliationPanel /> },
  { id: 'journal', en: 'Journal', ar: 'اليومية', render: () => <JournalPanel /> },
  { id: 'ledger', en: 'Ledger', ar: 'الأستاذ', render: () => <LedgerPanel /> },
  { id: 'trial-balance', en: 'Trial balance', ar: 'ميزان المراجعة', render: () => <TrialBalancePanel /> },
  { id: 'profit-and-loss', en: 'Profit & loss', ar: 'الأرباح والخسائر', render: () => <ProfitLossPanel /> },
  { id: 'balance-sheet', en: 'Balance sheet', ar: 'الميزانية', render: () => <BalanceSheetPanel /> },
  { id: 'statements', en: 'Statements', ar: 'كشوف الحساب', render: () => <StatementsPanel /> },
  { id: 'manual', en: 'Manual journal', ar: 'قيد يدوي', render: () => <ManualJournalPanel /> },
  { id: 'months', en: 'Months', ar: 'الأشهر', render: () => <PeriodsPanel /> },
  { id: 'setup', en: 'Setup & completeness', ar: 'الإعداد والاكتمال', render: () => <SetupPanel /> },
];

/** A record or workflow with its own address: a full page, without the tabs. */
function workflow(path: string[]) {
  const [view, key, action] = path;
  if (view === 'journal' && key) return action === 'reverse' ? <ReversePage key={key} entryId={key} /> : <EntryPage key={key} entryId={key} />;
  if (view === 'months' && key && (action === 'close' || action === 'reopen')) return <MonthActionPage key={`${key}${action}`} month={key} action={action} />;
  if (view === 'setup' && key === 'opening') return <OpeningPage />;
  if (view === 'setup' && key === 'review' && action) return <ReviewPage key={action} eventId={action} />;
  return null;
}

/** Admin-only books: the general ledger, its reports and month control. */
export function AccountingPage() {
  const { user } = useAuth();
  if (user?.role !== 'ADMIN') return <Notice tone="problem">Only an admin can open the accounting books. / المحاسبة للمسؤول فقط.</Notice>;
  return <Books />;
}

function Books() {
  const location = useLocation();
  const path = (useParams()['*'] ?? '').split('/').filter(Boolean);
  // Old addresses (`/accounting?view=ledger`) keep working, filters included.
  const old = new URLSearchParams(location.search);
  const oldView = path.length === 0 ? views.find(view => view.id === old.get('view')) : undefined;
  if (oldView) {
    old.delete('view');
    return <Navigate to={`/accounting/${oldView.id}${old.size ? `?${old}` : ''}`} replace />;
  }
  if (path.length === 0) return <Start />;
  const full = workflow(path);
  const current = views.find(view => view.id === path[0]);
  if (!current || (!full && path.length > 1)) return <Navigate to="/accounting" replace />;
  return (
    <div className="report-print-root min-w-0 space-y-4 text-slate-900">
      {full ?? (
        <>
          <PageHeader className="print:hidden" icon={<Landmark />} title={{ en: 'Accounting', ar: 'المحاسبة' }}
            description="One set of books in USD with original currencies kept, posted automatically from every saved operation. / دفتر واحد بالدولار مع الاحتفاظ بالعملات الأصلية، يُرحّل تلقائيًا من كل عملية محفوظة." />
          <nav aria-label="Accounting sections / أقسام المحاسبة" className="flex flex-wrap gap-x-1 border-b border-slate-200 print:hidden">
            {views.map(view => {
              const active = view.id === current.id;
              return (
                <Link key={view.id} to={`/accounting/${view.id}`} aria-current={active ? 'page' : undefined}
                  className={cn('-mb-px flex flex-col items-start border-b-2 px-3 pb-2 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40',
                    active ? 'border-brand-600 font-semibold text-brand-800' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900')}>
                  <span>{view.en}</span>
                  <span dir="rtl" className="text-xs font-normal text-slate-500">{view.ar}</span>
                </Link>
              );
            })}
          </nav>
          <JustDone />
          <div key={current.id}>{current.render()}</div>
        </>
      )}
    </div>
  );
}

/** What a finished page hands back, shown on whichever list it returns to. */
function JustDone() {
  const here = useBackHere();
  const state = useLocation().state as { posted?: { id: string; number: string }; reviewed?: 'REBUILT' | 'ACCEPTED' } | null;
  if (state?.posted)
    return <Verdict ok><span>Posted / تم الترحيل</span><Link to={`/accounting/journal/${state.posted.id}`} state={here} className="underline"><bdi dir="ltr">{state.posted.number}</bdi></Link></Verdict>;
  if (state?.reviewed)
    return <Verdict ok>{state.reviewed === 'REBUILT' ? 'Event rebuilt / أُعيد بناء الحدث' : 'Event accepted with no ledger effect / قُبل الحدث بلا أثر محاسبي'}</Verdict>;
  return null;
}

/** Until the opening entry is posted there are no books to read: start on setup. */
function Start() {
  const settings = useAccountingQuery<{ openingEntryId: string | null }>('settings');
  return <Loaded query={settings}>{data => <Navigate to={`/accounting/${data.openingEntryId ? 'reconciliation' : 'setup'}`} replace />}</Loaded>;
}
