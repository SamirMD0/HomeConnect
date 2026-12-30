/** Shared parts of the expense, cheque and exchange pages. */
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Card } from '../../components/ui';
import { Button, buttonClasses } from '../../components/ui/Button';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { useTreasuryContext } from './hooks';
import { fieldClass, Field, Money, State } from './TreasuryUI';
import { normalizeFinancialError } from '../customer-financial/utils/financial-form-errors';
import { countDifference } from './treasury-format';
import type { CashBox, Currency } from './types';

/** Who may open these pages: admins, and accountants where `accountant` says so. */
export function ExtrasGate({ accountant = false, children }: { accountant?: boolean; children: ReactNode }) {
  const context = useTreasuryContext();
  if (
    !context.allowed ||
    (!context.admin && !(accountant && context.user?.role === 'ACCOUNTANT')) ||
    context.scope?.selection?.kind === 'none'
  )
    return <State kind="no-access" />;
  if (!context.enabled) return <State kind="loading" />;
  return <div className="min-w-0 space-y-4 text-slate-900" data-treasury-extras>{children}</div>;
}

export function NeedsBranch() {
  return (
    <p role="status" className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800">
      Select one branch to record a movement / اختر فرعًا واحدًا لتسجيل حركة
    </p>
  );
}

/** The server's own words for a refusal, a 403 included. */
const reasonOf = (error: unknown) =>
  (error as { response?: { data?: { error?: { message?: string } } } } | null)?.response?.data?.error?.message ||
  normalizeFinancialError(error).message;
const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;
const codeOf = (error: unknown) =>
  (error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;
/** No answer, or the server broke: the save may have happened. */
export const answerLost = (error: unknown) => {
  const status = statusOf(error);
  return status === undefined || status >= 500;
};

/** A refused save in the server's words; an unanswered one never says it failed. */
export function SaveError({ error, check, failed = 'Could not save / تعذّر الحفظ', lostText, lostTitle = 'It may have been saved / ربما تم الحفظ' }: {
  error: unknown; check?: { to: string; label: string };
  /** For a page whose action is not "save": what failed, and what an unanswered request means. */
  failed?: string; lostText?: string; lostTitle?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) ref.current?.focus();
  }, [error]);
  if (!error) return null;
  const lost = typeof error !== 'string' && answerLost(error),
    repeated = codeOf(error) === 'IDEMPOTENCY_CONFLICT';
  const message =
    typeof error === 'string'
      ? error
      : lost
        ? lostText ?? 'No answer from the server. Check before trying again; pressing Save again here will not save it twice. / لم يصل رد من الخادم. تحقق قبل إعادة المحاولة؛ الضغط على حفظ مجدداً لن يكرر الحفظ.'
        : repeated
          ? 'This was already saved from an earlier try. Check the list. / حُفظ هذا في محاولة سابقة. تحقق من القائمة.'
          : reasonOf(error);
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <p className="font-semibold">{lost ? lostTitle : failed}</p>
      <p dir="auto">{message}</p>
      {(lost || repeated) && check && (
        <Link to={check.to} className="font-semibold underline">
          {check.label}
        </Link>
      )}
    </div>
  );
}

/** A read that failed with nothing to show: what happened, a way to try again and a way back. */
export function ReadProblem({ error, retry, back, goneText = 'Not found in this branch / غير موجود في هذا الفرع', englishOnly = false }: {
  error: unknown; retry: () => void; back?: { to: string; label: string }; goneText?: string;
  /** Product and inventory screens are read in English. */
  englishOnly?: boolean;
}) {
  const say = (both: string) => englishOnly ? both.split(' / ')[0] : both;
  const status = statusOf(error);
  const gone = status === 404;
  return (
    <div role="alert" className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-8 text-center">
      <p className="font-semibold">
        {gone
          ? goneText
          : status === 403
            ? say('No access / غير مسموح')
            : say('Could not load / تعذّر التحميل')}
      </p>
      <p className="text-sm text-slate-600" dir="auto">
        {answerLost(error) ? say('Check the connection and try again. / تحقق من الاتصال وحاول مجدداً.') : reasonOf(error)}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {!gone && status !== 403 && (
          <Button variant="secondary" onClick={retry}>
            {say('Retry / إعادة المحاولة')}
          </Button>
        )}
        {back && (
          <Link to={back.to} className="text-sm font-semibold text-brand-700 underline">
            {back.label}
          </Link>
        )}
      </div>
    </div>
  );
}

/** Filters and the page number live in the address, so Back and reload keep them. */
export function useListAddress() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 25, 50, 100].includes(Number(params.get('pageSize'))) ? Number(params.get('pageSize')) : 10;
  /** Any change but the page itself goes back to the first page. */
  const set = (patch: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (!('page' in patch)) next.delete('page');
        for (const [name, value] of Object.entries(patch)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      // The way back to the list this page was opened from is kept too.
      { replace: true, state }
    );
  return { params, page, pageSize, set };
}

/** The list address a detail or form page was opened from. */
export function useBackTo(list: string) {
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '';
  return { to: `${list}${from}`, state: { from } };
}

export function DateInput({ label, value, onChange, ...rest }: {
  label: string; value: string; onChange: (value: string) => void; min?: string; max?: string; readOnly?: boolean; required?: boolean;
}) {
  return (
    <Field label={label}>
      <input type="date" className={fieldClass} value={value} onChange={(event) => onChange(event.target.value)} {...rest} />
    </Field>
  );
}

export function NoteInput({ value, onChange, label = 'Note (optional) / ملاحظة (اختياري)' }: {
  value: string; onChange: (value: string) => void; label?: string;
}) {
  return (
    <Field label={label}>
      <textarea className={fieldClass} rows={2} maxLength={1000} dir="auto" value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

/** The form on the main side and, beside it, what saving will do. */
export function FormLayout({ children, summary }: { children: ReactNode; summary: ReactNode }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">{children}</div>
      <Card dense className="space-y-3 lg:sticky lg:top-4">
        {summary}
      </Card>
    </div>
  );
}

export function Summary({ rows, title = 'Summary / الملخص' }: { rows: [string, ReactNode][]; title?: string }) {
  return (
    <>
      <h2 className="text-base font-semibold">{title}</h2>
      <dl className="space-y-2 text-sm">
        {rows.map(([label, value], index) => (
          <div key={index} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-slate-500">{label}</dt>
            <dd className="user-text font-semibold" dir="auto">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** What a box would hold after money moves, or null while the amount is not one yet. */
export function balanceAfter(balance: string | undefined, amount: string, currency: Currency, direction: 'in' | 'out') {
  if (!balance || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)) return null;
  return countDifference(balance, direction === 'out' ? amount : `-${amount}`, currency);
}

/** A box before and after money moves: the two lines a summary shows for it. */
export function boxRows(box: CashBox | undefined, amount: string, direction: 'in' | 'out'): [string, ReactNode][] {
  if (!box) return [];
  const after = balanceAfter(box.balance, amount, box.currency, direction);
  return [
    [`${box.name} · now / الآن`, <Money key="now" value={box.balance} currency={box.currency} />],
    [`${box.name} · after / بعد`, after === null ? null : <Money key="after" value={after} currency={box.currency} className={after.startsWith('-') ? 'text-amber-700' : ''} />],
  ];
}

/** Figures a summary needs could not be read: said beside the form, which still works. */
export function FiguresFailed({ retry }: { retry: () => void }) {
  return (
    <p role="alert" className="text-sm text-amber-700">
      Some figures could not be loaded. / تعذّر تحميل بعض الأرقام.{' '}
      <button type="button" className="font-semibold underline" onClick={retry}>Retry</button>
    </p>
  );
}

export function LeaveAsk({ leave }: { leave: { asking: boolean; cancel: () => void; confirm: () => void } }) {
  return leave.asking ? (
    <ConfirmPopup
      title="Leave this page? / مغادرة الصفحة؟"
      message="What you entered will be lost. Confirm leaves; Cancel stays here. / ستفقد ما أدخلته."
      onCancel={leave.cancel}
      onConfirm={leave.confirm}
    />
  ) : null;
}

export function FieldError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="text-sm font-semibold text-red-700">
      {message}
    </p>
  ) : null;
}

/** Cancel and the one blue action, in the same place on every form. */
export function FormActions({ to, state, saving, disabled, label, cancelLabel = 'Cancel / إلغاء' }: {
  to: string; state?: unknown; saving: boolean; disabled: boolean; label: string; cancelLabel?: string;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Link to={to} state={state} className={buttonClasses('secondary', 'lg')}>
        {cancelLabel}
      </Link>
      <Button type="submit" size="lg" isLoading={saving} disabled={disabled}>
        {label}
      </Button>
    </div>
  );
}

export const AMOUNT_ERROR = {
  USD: 'Enter an amount above zero, up to two decimals / أدخل مبلغاً أكبر من صفر',
  LBP: 'Enter a whole LBP amount above zero / أدخل مبلغاً صحيحاً بالليرة',
};
export const amountError = (amount: string, currency: Currency) =>
  (currency === 'LBP' ? /^\d+$/ : /^\d+(\.\d{1,2})?$/).test(amount) && Number(amount) > 0 ? '' : AMOUNT_ERROR[currency];
