import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/cn';
import { accountingErrorText } from './api';

export const inputClass =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30';

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1 text-xs font-semibold text-slate-700', className)}>
      <span>{label}</span>
      {children}
    </label>
  );
}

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
export function Verdict({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <p role="status" className={cn('inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold', ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
      {ok ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4" aria-hidden="true" />}
      {ok ? yes : no}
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

export function QueryState({ query, empty, children }: { query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown; data?: unknown }; empty?: boolean; children: ReactNode }) {
  if (query.isLoading) return <p role="status" className="py-10 text-center text-sm text-slate-500">Loading… / جارٍ التحميل…</p>;
  if (query.isError)
    return (
      <div className="space-y-3">
        <Notice tone="problem">{accountingErrorText(query.error)}</Notice>
        <Button variant="secondary" size="sm" onClick={() => query.refetch()}>Try again / حاول مجددًا</Button>
      </div>
    );
  if (empty) return <p className="rounded-lg bg-slate-50 py-10 text-center text-sm text-slate-500">Nothing to show for these filters. / لا شيء لعرضه بهذه الفلاتر.</p>;
  return <>{children}</>;
}

/** Dense financial table: sticky header, numbers aligned to the end edge. */
export function LedgerTable({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 print:max-h-none print:overflow-visible">
      <table className={cn('w-full border-collapse text-sm',
        '[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:border-b [&_thead_th]:border-slate-200 [&_thead_th]:bg-slate-50 [&_thead_th]:px-3 [&_thead_th]:py-2 [&_thead_th]:text-start [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:text-slate-600',
        '[&_td]:border-b [&_td]:border-slate-100 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_tbody_tr:hover]:bg-slate-50/70',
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
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{subtitle}</p>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2 print:hidden">{action}</div>}
      </div>
      {children}
    </section>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden [&>*]:w-44">{children}</div>;
}

/** Shown only on paper: what this is, for which dates, and when it was printed. */
/** The print stamp under a section's own title, which prints once; `title` names the report for screen readers. */
export function PrintHeading({ title, range }: { title: string; range?: string }) {
  return (
    <div className="mb-4 hidden border-b border-slate-300 pb-2 print:block" aria-label={title}>
      <p className="text-xs text-slate-600">{range ? `${range} · ` : ''}Printed / طُبع {new Date().toLocaleString('en-GB')}</p>
    </div>
  );
}
export function PrintButton() {
  return (
    <Button variant="secondary" size="sm" onClick={() => window.print()}>
      <Printer className="h-4 w-4" aria-hidden="true" /> Print / طباعة
    </Button>
  );
}

export interface Account { id: string; code: string; nameEn: string; nameAr: string; accountClass: number; nature: string; isPostable: boolean; isControl: boolean; isActive: boolean }
export function accountLabel(account: Pick<Account, 'code' | 'nameEn' | 'nameAr'>) {
  return `${account.code} · ${account.nameEn} / ${account.nameAr}`;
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
