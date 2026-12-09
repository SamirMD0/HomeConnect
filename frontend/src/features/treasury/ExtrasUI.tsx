import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Button, buttonClasses } from '../../components/ui/Button';
import { useTreasuryContext } from './hooks';
import { Field, fieldClass, State } from './TreasuryUI';
import type { CashBox, Currency } from './types';
import { normalizeFinancialError } from '../customer-financial/utils/financial-form-errors';

export function ExtrasFrame({
  title,
  intro,
  children,
  accountant = false,
}: {
  title: string;
  intro: string;
  children: ReactNode;
  accountant?: boolean;
}) {
  const context = useTreasuryContext();
  if (
    !context.allowed ||
    (!context.admin && !(accountant && context.user?.role === 'ACCOUNTANT')) ||
    context.scope?.selection?.kind === 'none'
  )
    return <State kind="no-access" />;
  if (!context.enabled) return <State kind="loading" />;
  return (
    <div className="min-w-0 space-y-6 text-slate-900" data-treasury-extras>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            to="/treasury"
            className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand-700"
          >
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            Funds box / الصندوق
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">{intro}</p>
        </div>
      </header>
      <nav aria-label="Treasury sections / أقسام الصندوق" className="flex flex-wrap gap-2">
        {(!context.admin && accountant
          ? [['expenses', 'Expenses / المصاريف']]
          : [
              ['expenses', 'Expenses / المصاريف'],
              ['cheques', 'Cheques / الشيكات'],
              ['exchanges', 'Currency exchange / صرف العملات'],
            ]
        ).map(([path, label]) => (
          <Link key={path} to={`/treasury/${path}`} className={buttonClasses('secondary', 'lg')}>
            {label}
          </Link>
        ))}
      </nav>
      {!context.canWrite && (
        <p
          role="status"
          className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800"
        >
          Select one branch to record a movement / اختر فرعًا واحدًا لتسجيل حركة
        </p>
      )}
      {children}
    </div>
  );
}
export function FormError({ error }: { error: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const message =
    typeof error === 'string' ? error : error ? normalizeFinancialError(error).message : '';
  useEffect(() => {
    if (message) ref.current?.focus();
  }, [message]);
  return message ? (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
    >
      <p className="font-semibold">Could not save / تعذّر الحفظ</p>
      <p className="mt-1" dir="auto">
        {message}
      </p>
    </div>
  ) : null;
}
export function QueryState({
  pending,
  error,
  retry,
}: {
  pending: boolean;
  error: unknown;
  retry: () => void;
}) {
  return pending ? (
    <State kind="loading" />
  ) : error ? (
    <State
      kind={normalizeFinancialError(error).status === 403 ? 'no-access' : 'error'}
      retry={retry}
    />
  ) : null;
}
export function Refresh({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="secondary" size="lg" icon={<RefreshCw aria-hidden="true" />} onClick={onClick}>
      Refresh / تحديث
    </Button>
  );
}
export function BoxSelect({
  boxes,
  currency,
  value,
  onChange,
  label = 'Funds box / الصندوق',
  required = true,
}: {
  boxes: CashBox[];
  currency: Currency;
  value: string;
  onChange: (id: string) => void;
  label?: string;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <select
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
      >
        <option value="">Choose a box / اختر صندوقًا</option>
        {boxes
          .filter(
            (box) => box.isActive && box.currency === currency && box.kind !== 'CHEQUE_WALLET'
          )
          .map((box) => (
            <option key={box.id} value={box.id}>
              {box.name} · {box.currency}
            </option>
          ))}
      </select>
    </Field>
  );
}
export function CurrencySelect({
  value,
  onChange,
}: {
  value: Currency;
  onChange: (currency: Currency) => void;
}) {
  return (
    <Field label="Currency / العملة">
      <select
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value as Currency)}
      >
        <option value="USD">USD</option>
        <option value="LBP">LBP</option>
      </select>
    </Field>
  );
}
