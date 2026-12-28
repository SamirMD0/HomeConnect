import { useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { usePrintAll } from '../../components/ui/usePrintAll';
import { cn } from '../../lib/cn';
import { branchesApi } from '../branches/branches';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { DateInput, FieldError, ReadProblem, SaveError, useListAddress } from '../treasury/extras-page';
import { Field, fieldClass, State } from '../treasury/TreasuryUI';

const grouping = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
/** Exact decimal strings from the server, grouped for reading; never re-rounded. */
export function formatAmount(value: string | null | undefined, currency: string = 'USD'): string {
  if (value === null || value === undefined || value === '') return '';
  const [int, frac] = value.replace('-', '').split('.');
  const grouped = (currency === 'LBP' ? whole : grouping).format(Number(int)).split('.')[0];
  const decimals = currency === 'LBP' ? '' : `.${(frac ?? '').padEnd(2, '0').slice(0, Math.max(2, (frac ?? '').length))}`;
  return `${value.startsWith('-') ? '−' : ''}${grouped}${decimals}`;
}
export const isZero = (value: string | null | undefined) => !value || /^-?0(?:\.0+)?$/.test(value);

/** A right-aligned, tabular amount. Empty when zero unless `showZero`. */
export function Amount({ value, currency = 'USD', showZero = false, tone, className }: {
  value: string | null | undefined; currency?: string; showZero?: boolean; tone?: 'in' | 'out' | 'problem'; className?: string;
}) {
  if (!showZero && isZero(value)) return <span className="text-slate-300">—</span>;
  return (
    <bdi dir="ltr" className={cn('whitespace-nowrap tabular-nums', tone === 'in' && 'text-emerald-700', tone === 'problem' && 'font-semibold text-red-700', className)}>
      {formatAmount(value, currency)}
      {currency !== 'USD' && <span className="ms-1 text-[0.8em] font-medium text-slate-500">{currency}</span>}
    </bdi>
  );
}

export function Pill({ tone, children }: { tone: 'done' | 'open' | 'warn' | 'problem' | 'quiet'; children: ReactNode }) {
  const tones = {
    done: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
    open: 'bg-brand-50 text-brand-800 ring-brand-600/20',
    warn: 'bg-amber-50 text-amber-900 ring-amber-600/25',
    problem: 'bg-red-50 text-red-800 ring-red-600/20',
    quiet: 'bg-slate-100 text-slate-700 ring-slate-500/15',
  };
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', tones[tone])}>{children}</span>;
}

/** A plain verdict line: green when the check holds, red when it does not. */
export function Verdict({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <p role="status" className={cn('flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold', ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
      {ok ? <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />}
      {children}
    </p>
  );
}

const noticeTones = { warn: 'bg-amber-50 text-amber-900', problem: 'bg-red-50 text-red-800', info: 'bg-brand-50 text-brand-900' } as const;
export function Notice({ tone = 'warn', children }: { tone?: keyof typeof noticeTones; children: ReactNode }) {
  return (
    <div role={tone === 'problem' ? 'alert' : 'status'} className={cn('rounded-lg px-4 py-3 text-sm leading-6', noticeTones[tone])}>
      {children}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p role="status" className="p-8 text-center text-sm text-slate-600">{children}</p>
);

/** A refused action in the server's words; an unanswered one never says it failed. */
export function ActionError({ error, failed, check }: { error: unknown; failed: string; check?: { to: string; label: string } }) {
  return (
    <SaveError error={error} failed={failed} check={check} lostTitle="It may have been done / ربما تم التنفيذ"
      lostText="No answer from the server. Check before trying again; trying again here will not do it twice. / لم يصل رد من الخادم. تحقّق قبل إعادة المحاولة؛ لن يتكرر التنفيذ." />
  );
}

interface Read<T> { data: T | undefined; error: unknown; refetch: () => unknown }
/**
 * Loading, failed (with Retry, never shown as empty), record gone, and figures
 * kept on screen and marked as old when a later read fails.
 */
export function Loaded<T>({ query, back, children }: { query: Read<T>; back?: { to: string; label: string }; children: (data: T) => ReactNode }) {
  const retry = () => void query.refetch();
  if (query.data === undefined)
    return query.error ? <ReadProblem error={query.error} retry={retry} back={back} goneText="This record is no longer there / هذا السجل لم يعد موجوداً" /> : <State kind="loading" />;
  return (
    <>
      {query.error ? <RefreshFailed onRetry={retry} /> : null}
      {children(query.data)}
    </>
  );
}

/** A second read that failed: names what is missing, without calling the whole page old. */
export function PartFailed({ what, retry }: { what: string; retry: () => void }) {
  return (
    <p role="alert" className="text-sm text-amber-800">
      <span>{what}</span>{' '}
      <button type="button" className="font-semibold underline" onClick={retry}>Retry / إعادة المحاولة</button>
    </p>
  );
}

export function useBranchNames() {
  const query = useQuery({ queryKey: ['accounting', 'branches'], queryFn: branchesApi.list });
  const list = query.data ?? [];
  return {
    list,
    name: new Map(list.map(branch => [branch.id, branch.name])),
    failed: query.isError ? <PartFailed what="Branch names could not be loaded. / تعذّر تحميل أسماء الفروع." retry={() => void query.refetch()} /> : null,
  };
}

/** Dates and branch of a report, kept in the address. */
export function useRange() {
  const list = useListAddress();
  const today = todayAsBusinessDate();
  const from = list.params.get('from') || `${today.slice(0, 7)}-01`;
  const to = list.params.get('to') || today;
  const branchId = list.params.get('branch') || '';
  return { ...list, from, to, branchId, backwards: from > to };
}
export function RangeFields({ range, branch = true, single = false }: { range: ReturnType<typeof useRange>; branch?: boolean; single?: boolean }) {
  const branches = useBranchNames();
  return (
    <>
      {!single && <DateInput label="From / من" value={range.from} onChange={value => range.set({ from: value })} />}
      <DateInput label={single ? 'As of / حتى تاريخ' : 'To / إلى'} value={range.to} onChange={value => range.set({ to: value })} />
      {branch && (
        <Field label="Branch / الفرع">
          <select className={fieldClass} value={range.branchId} onChange={event => range.set({ branch: event.target.value })}>
            <option value="">Whole shop / كل المحل</option>
            {branches.list.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
      )}
      {!single && range.backwards && <div className="self-end"><FieldError message="“From” is after “To”. / تاريخ البداية بعد النهاية." /></div>}
      {branch && branches.failed}
    </>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-start gap-3 print:hidden [&>label]:w-52 [&>label.wide]:w-80">{children}</div>;
}

/** Where a detail or form page was opened from, so Back returns to that list with its filters. */
export function useBackHere() {
  const location = useLocation();
  return { from: location.search, list: location.pathname };
}
export function useBack(fallback: string) {
  const state = useLocation().state as { from?: string; list?: string } | null;
  const list = state?.list ?? fallback, from = state?.from ?? '';
  return { to: `${list}${from}`, state: { from, list } };
}

/** Print every row of a paged list, not only the page on screen. */
export function usePrintEvery<T>(load: () => Promise<T[]>) {
  const [failed, setFailed] = useState(false);
  const all = usePrintAll(async () => { setFailed(false); return load(); }, () => setFailed(true));
  return { rows: all.rows, print: all.print, failed };
}
export function PrintButton({ onClick, failed }: { onClick?: () => void; failed?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {failed && <span role="alert" className="text-sm text-amber-800">Could not load every row to print. / تعذّر تحميل كل الأسطر للطباعة.</span>}
      <Button variant="secondary" size="sm" onClick={onClick ?? (() => window.print())}>
        <Printer className="size-4" aria-hidden="true" /> Print / طباعة
      </Button>
    </span>
  );
}

/** Dense financial table for statements with grouped rows: sticky header, numbers at the end edge. */
export function LedgerTable({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 print:max-h-none print:overflow-visible">
      <table className={cn('w-full border-collapse text-sm',
        '[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:border-b [&_thead_th]:border-slate-200 [&_thead_th]:bg-slate-50 [&_thead_th]:px-2 [&_thead_th]:py-2 [&_thead_th]:text-start [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:text-slate-600',
        '[&_td]:border-b [&_td]:border-slate-100 [&_td]:px-2 [&_td]:py-2 [&_td]:align-top [&_tbody_tr:hover]:bg-slate-50/70',
        '[&_.num]:text-end [&_th.num]:text-end [&_tfoot_td]:border-t-2 [&_tfoot_td]:border-slate-300 [&_tfoot_td]:bg-white [&_tfoot_td]:font-semibold', className)}>
        {children}
      </table>
    </div>
  );
}

export function Section({ title, subtitle, action, children }: { title: string; subtitle?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print:border-0 print:p-0 print:shadow-none">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{subtitle}</p>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2 print:hidden">{action}</div>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** Shown only on paper: for which dates, and when it was printed. `title` names the report for screen readers. */
export function PrintHeading({ title, range }: { title: string; range?: string }) {
  return (
    <div className="hidden border-b border-slate-300 pb-2 print:block" aria-label={title}>
      <p className="text-xs text-slate-600"><bdi dir="ltr">{range}</bdi></p>
      <p className="text-xs text-slate-600"><span>Printed / طُبع</span> <bdi dir="ltr">{new Date().toLocaleString('en-GB')}</bdi></p>
    </div>
  );
}

export const rangeText = (range: { from?: string; to: string }, branchName?: string) =>
  `${range.from ? `${range.from} → ` : ''}${range.to}${branchName ? ` · ${branchName}` : ''}`;

export interface Account { id: string; code: string; nameEn: string; nameAr: string; accountClass: number; nature: string; isPostable: boolean; isControl: boolean; isActive: boolean }
export function accountLabel(account: Pick<Account, 'code' | 'nameEn' | 'nameAr'>) {
  return `${account.code} · ${account.nameEn} / ${account.nameAr}`;
}
/** Code, then each language in its own element. */
export function AccountName({ code, nameEn, nameAr }: { code: string; nameEn: string; nameAr: string }) {
  return (
    <span className="user-text">
      <bdi dir="ltr" className="font-medium tabular-nums">{code}</bdi> <span className="text-slate-700">{nameEn}</span>{' '}
      <span dir="rtl" className="text-xs text-slate-500">{nameAr}</span>
    </span>
  );
}

export interface JournalLineRow { code: string; nameEn: string; nameAr: string; side: string; amountUsd: string; currency: string; nativeAmount: string; description: string }
export interface JournalEntryRow { id: string; number: string; entryDate: string; kind: string; memo: string; sourceType: string; reversalOf: string | null; reversedBy: string | null; createdBy: string | null; debitUsd: string; lines: JournalLineRow[] }
const kindText: Record<string, string> = { AUTO: 'Auto / تلقائي', MANUAL: 'Manual / يدوي', OPENING: 'Opening / افتتاحي', OPENING_CORRECTION: 'Opening correction / تصحيح افتتاحي', REVERSAL: 'Reversal / عكسي' };
export function KindPill({ kind }: { kind: string }) {
  return <Pill tone={kind === 'REVERSAL' ? 'warn' : kind === 'MANUAL' ? 'open' : 'quiet'}>{kindText[kind] ?? kind}</Pill>;
}

/** Bilingual names for the stored source codes; unknown codes show as they are. */
export const SOURCE_NAMES: Record<string, string> = {
  SALE: 'Sale / بيع', DEBT: 'Customer debt / دين زبون', PLAN: 'Installment plan / خطة تقسيط', EXPENSE: 'Expense / مصروف',
  CURRENCY_EXCHANGE: 'Currency exchange / صرف عملة', TREASURY_VOUCHER: 'Treasury voucher / سند خزينة', CHEQUE_HOLDING: 'Cheque / شيك',
  CHEQUE_OUT: 'Issued cheque / شيك صادر', SHORTAGE_WRITE_OFF: 'Shortage write-off / شطب عجز', ADVANCE_APPLICATION: 'Advance applied / تطبيق دفعة مقدمة',
  PREPAID: 'Prepayment / دفعة مسبقة', IMPORT_PAYMENT: 'Imported payment / دفعة مستوردة', SALE_RETURN: 'Sales return / مرتجع مبيعات',
  CREDIT_APPLICATION: 'Credit applied / تطبيق رصيد دائن', SUPPLIER_TRANSACTION: 'Supplier transaction / حركة مورد', STOCK_MOVEMENT: 'Stock movement / حركة مخزون',
  STOCK_PLACEMENT: 'Stock placement / توزيع مخزون', STOCK_TRANSFER: 'Stock transfer / نقل مخزون', INVENTORY_ADJUSTMENT: 'Stock adjustment / تسوية مخزون',
  PRODUCT_VALUE: 'Stock value / قيمة المخزون', RETURN_COST: 'Return cost / تكلفة المرتجع', OPENING: 'Opening entry / القيد الافتتاحي',
  MANUAL: 'Manual journal / قيد يدوي', NO_MONETARY_EFFECT: 'No money effect / بلا أثر مالي',
};
export const sourceName = (code: string) => SOURCE_NAMES[code] ?? code;
/** Stored memos start with the source code ("DEBT / حركة محاسبية"); show the bilingual name instead. */
export function friendlyText(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(/^([A-Z][A-Z_]+)(?:\s*\/\s*حركة محاسبية)?/, (match, code: string) => SOURCE_NAMES[code] ?? match);
}
