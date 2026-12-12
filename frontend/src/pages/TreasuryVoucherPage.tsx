import { Link, useParams } from 'react-router-dom';
import { buttonClasses } from '../components/ui/Button';
import { DocumentActions } from '../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../features/documents/components/DocumentPrintStyles';
import { useTreasuryContext, useTreasuryQuery } from '../features/treasury/hooks';
import { Money, State, Status } from '../features/treasury/TreasuryUI';
import { treasuryDate, typeLabels } from '../features/treasury/treasury-format';
import type { Voucher } from '../features/treasury/types';
export function TreasuryVoucherPage() {
  const { voucherId } = useParams();
  const context = useTreasuryContext();
  const query = useTreasuryQuery<Voucher>(`vouchers/${voucherId}`, undefined, !!voucherId);
  if (!context.allowed || context.scope?.selection?.kind === 'none')
    return <State kind="no-access" />;
  if (!context.enabled || query.isPending) return <State kind="loading" />;
  if (query.isError || !query.data)
    return <State kind="error" retry={() => void query.refetch()} />;
  const v = query.data;
  return (
    <div className="document-route space-y-4">
      <DocumentPrintStyles />
      <div className="no-print mx-auto flex max-w-[210mm] flex-wrap justify-between gap-3">
        <Link to="/treasury" className={buttonClasses('secondary')}>
          Back / رجوع
        </Link>
        <DocumentActions fileName={`${v.number}.pdf`} />
      </div>
      <article
        className="document-root mx-auto min-h-[270mm] max-w-[210mm] bg-white p-6 text-slate-900 shadow-sm sm:p-12"
        dir="ltr"
      >
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-brand-600 pb-6">
          <div className="flex items-center gap-4">
            <img src="/homeconnects-logo.webp" alt="" className="h-16 w-16 object-contain" />
            <div>
              <p className="text-2xl font-bold text-brand-700">Home Connect</p>
              <p className="mt-1 text-sm">
                <bdi dir="auto">{v.branch.name}</bdi> · {v.branch.code}
              </p>
            </div>
          </div>
          <div className="text-end">
            <h1 className="text-xl font-bold">Treasury voucher / سند صندوق</h1>
            <p className="mt-2 font-mono text-lg">{v.number}</p>
            <p className="mt-1 text-sm">
              <bdi>{treasuryDate(v.businessDate)}</bdi>
            </p>
          </div>
        </header>
        <div className="my-8 flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">{typeLabels[v.type]}</h2>
          <Status status={v.status} />
        </div>
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-6">
          <p className="mb-2 text-sm text-brand-800">Amount / المبلغ</p>
          <p className="overflow-x-auto text-3xl">
            <Money value={v.amount} currency={v.currency} />
          </p>
          <p className="mt-3 text-sm text-slate-700">
            Saved USD amount / القيمة المحفوظة بالدولار: <Money value={v.baseUsd} currency="USD" />
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Saved rate / سعر الصرف المحفوظ:{' '}
            <bdi>
              1 USD = {v.exchangeRate} {v.currency}
            </bdi>
          </p>
        </div>
        <dl className="my-8 grid gap-6 sm:grid-cols-2">
          {[
            ['From / من', v.fromBox?.name ?? '—'],
            ['To / إلى', v.toBox?.name ?? '—'],
            ['Recorded by / المسجّل', v.createdBy.fullName],
            ['Confirmed by / المستلم', v.confirmedBy?.fullName ?? '—'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="mt-2 break-words font-semibold">
                <bdi dir="auto">{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        {(v.reason || v.rejectReason) && (
          <section className="border-y border-slate-200 py-5">
            <h2 className="mb-2 font-semibold">Reason / السبب</h2>
            <p className="whitespace-pre-wrap break-words">
              <bdi dir="auto">{v.rejectReason ?? v.reason}</bdi>
            </p>
          </section>
        )}
        {v.sourceType === 'CUSTOMER_PAYMENT' && (
          <p className="no-print mt-5">
            <Link className="text-brand-700 underline" to={`/payments/${v.sourceId}/receipt`}>
              Customer payment receipt / إيصال دفعة الزبون
            </Link>
          </p>
        )}
        <footer className="mt-16 border-t border-slate-200 pt-4 text-xs text-slate-600">
          {v.status === 'PENDING'
            ? 'Pending handover. This money has not moved yet. / تسليم معلّق. لم ينتقل هذا المال بعد.'
            : 'Saved voucher exchange rate; today’s valuation may differ. / سعر الصرف المحفوظ في السند؛ قد تختلف قيمة اليوم.'}
          <p className="mt-2">
            {v.number} · {treasuryDate(v.businessDate)}
          </p>
        </footer>
      </article>
    </div>
  );
}
