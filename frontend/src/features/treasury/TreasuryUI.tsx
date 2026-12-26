import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { exactMoney, statusLabels } from './treasury-format';
import type { Currency } from './types';

export const fieldClass =
  'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500';
export function Field({
  label,
  children,
  help,
}: {
  label: string;
  children: ReactNode;
  help?: string;
}) {
  return (
    <label className="block space-y-1.5 text-sm font-medium text-slate-800">
      <span>{label}</span>
      {children}
      {help && <span className="block text-sm font-normal text-slate-600">{help}</span>}
    </label>
  );
}
export function Money({
  value,
  currency,
  className = '',
}: {
  value: string;
  currency: Currency;
  className?: string;
}) {
  return (
    <bdi dir="ltr" className={`whitespace-nowrap font-semibold tabular-nums ${className}`}>
      {exactMoney(value, currency)}
    </bdi>
  );
}
export function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function State({
  kind,
  retry,
}: {
  kind: 'loading' | 'empty' | 'error' | 'no-access';
  retry?: () => void;
}) {
  const labels = {
    loading: ['Loading funds… / تحميل الصناديق…', 'Please wait / يرجى الانتظار'],
    empty: [
      'No records yet / لا توجد سجلات',
      'Records appear here after money is recorded / تظهر السجلات بعد تسجيل الحركات',
    ],
    error: [
      'Could not load these records / تعذّر تحميل السجلات',
      'Refresh to try again / حدّث للمحاولة مجدداً',
    ],
    'no-access': [
      'No access / غير مسموح',
      'Ask an admin to check your branch access / اطلب من المسؤول مراجعة صلاحية الفرع',
    ],
  };
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center"
    >
      <p className="font-semibold text-slate-900">{labels[kind][0]}</p>
      <p className="mt-2 text-sm text-slate-600">{labels[kind][1]}</p>
      {retry && (
        <Button variant="secondary" className="mt-4" onClick={retry}>
          Refresh / تحديث
        </Button>
      )}
    </div>
  );
}
export function Status({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${status === 'PENDING' ? 'bg-amber-50 text-amber-900' : status === 'POSTED' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}
    >
      {statusLabels[status] ?? status}
    </span>
  );
}
/** `state` lets the voucher page go back to the list or statement it was opened from. */
export function VoucherLink({
  id,
  children,
  state,
}: {
  id: string;
  children?: ReactNode;
  state?: unknown;
}) {
  return (
    <Link
      state={state}
      className="rounded text-brand-700 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
      to={`/treasury/vouchers/${id}/print`}
    >
      {children ?? 'Print voucher / طباعة السند'}
    </Link>
  );
}
export const tableClass =
  'w-full text-start text-sm [&_th]:whitespace-nowrap [&_th]:border-b [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:p-3 [&_th]:text-start [&_th]:font-semibold [&_th]:text-slate-600 [&_td]:border-b [&_td]:border-slate-100 [&_td]:p-3';
