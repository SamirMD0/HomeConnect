import { Landmark } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader';
import { useAuth } from '../../hooks/useAuth';
import { cn } from '../../lib/cn';
import '../reports/print.css';
import { OpeningPanel } from './OpeningPanel';
import { ManualJournalPanel, PeriodsPanel } from './PeriodsPanel';
import { BalanceSheetPanel, JournalPanel, LedgerPanel, ProfitLossPanel, ReconciliationPanel, StatementsPanel, TrialBalancePanel } from './ReportsPanels';
import { useAccountingQuery } from './api';
import { Notice } from './ui';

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
  { id: 'setup', en: 'Setup & completeness', ar: 'الإعداد والاكتمال', render: () => <OpeningPanel /> },
] as const;

/** Admin-only books: the general ledger, its reports and month control. */
export function AccountingPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const settings = useAccountingQuery<{ openingEntryId: string | null }>('settings');
  if (user?.role !== 'ADMIN') return <Notice tone="problem">Only an admin can open the accounting books. / المحاسبة للمسؤول فقط.</Notice>;
  // Until the opening entry is posted there are no books to read: start on setup.
  const fallback = settings.data && !settings.data.openingEntryId ? views[views.length - 1] : views[0];
  const current = views.find(view => view.id === params.get('view')) ?? fallback;
  return (
    <div className="report-print-root min-w-0 space-y-6 text-slate-900">
      <PageHeader className="print:hidden" icon={<Landmark />} title={{ en: 'Accounting', ar: 'المحاسبة' }}
        description="One set of books in USD with original currencies kept, posted automatically from every saved operation. / دفتر واحد بالدولار مع الاحتفاظ بالعملات الأصلية، يُرحّل تلقائيًا من كل عملية محفوظة." />
      <nav aria-label="Accounting sections / أقسام المحاسبة" className="-mb-px flex gap-1 overflow-x-auto border-b border-slate-200 print:hidden">
        {views.map(view => {
          const active = view.id === current.id;
          return (
            <button key={view.id} type="button" aria-current={active ? 'page' : undefined} onClick={() => setParams({ view: view.id })}
              className={cn('flex shrink-0 flex-col items-start border-b-2 px-3 pb-2 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40',
                active ? 'border-brand-600 font-semibold text-brand-800' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900')}>
              <span>{view.en}</span>
              <span dir="rtl" className="text-xs font-normal text-slate-500">{view.ar}</span>
            </button>
          );
        })}
      </nav>
      <div key={current.id}>{current.render()}</div>
    </div>
  );
}
