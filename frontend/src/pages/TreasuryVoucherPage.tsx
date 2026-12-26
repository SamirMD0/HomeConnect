import { Link, useLocation, useParams } from 'react-router-dom';
import { DetailHeader } from '../components/ui/Detail';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { isRecordGone } from '../lib/record-gone';
import { DocumentActions } from '../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../features/documents/components/DocumentPrintStyles';
import { useTreasuryContext, useTreasuryQuery } from '../features/treasury/hooks';
import { Money, State, Status } from '../features/treasury/TreasuryUI';
import { treasuryDate, typeLabels } from '../features/treasury/treasury-format';
import type { Voucher } from '../features/treasury/types';
/** Where a voucher's money came from, with a link when a screen shows that record. */
function voucherSource(v: Voucher, role: string | undefined): { label: string; to?: string } {
  const admin = role === 'ADMIN';
  switch (v.sourceType) {
    case 'BOX_OPENING':
      return { label: 'Opening count / عدّ الافتتاح' };
    case 'BOX_ADJUSTMENT':
      return { label: 'Box adjustment / تسوية صندوق' };
    case 'BOX_TRANSFER':
      return { label: 'Box transfer or handover / تحويل أو تسليم' };
    case 'BOX_DAILY_CLOSE':
      return { label: 'Daily close difference / فرق الإقفال اليومي' };
    case 'CUSTOMER_PAYMENT':
      return {
        label: 'Customer payment receipt / إيصال دفعة الزبون',
        to: `/payments/${v.sourceId}/receipt`,
      };
    case 'CUSTOMER_REFUND':
      return { label: 'Customer refund / رد نقدي' };
    case 'CUSTOMER_ADVANCE_REFUND':
      return { label: 'Deposit refund / رد عربون' };
    case 'SUPPLIER_PAYMENT':
      return { label: 'Supplier payment / دفعة مورّد' };
    case 'RETURN_REVERSAL':
      return { label: 'Recovered refund / استرداد مبلغ مرتجع' };
    case 'SHORTAGE_SETTLEMENT':
      return {
        label: 'Staff shortage settlement / تسديد عجز',
        to: admin ? '/treasury?tab=shortages&includeSettled=true' : undefined,
      };
    case 'EXPENSE':
      return {
        label: 'Expense / مصروف',
        to: admin || role === 'ACCOUNTANT' ? `/treasury/expenses?expense=${v.sourceId}` : undefined,
      };
    case 'CURRENCY_EXCHANGE':
      return {
        label: 'Currency exchange / صرف عملات',
        to: admin ? `/treasury/exchanges?exchange=${v.sourceId}` : undefined,
      };
    case 'CHEQUE_DEPOSIT':
    case 'CHEQUE_OUT':
      return { label: 'Cheque / شيك', to: admin ? '/treasury/cheques' : undefined };
    default:
      return { label: v.sourceType };
  }
}

export function TreasuryVoucherPage() {
  const { voucherId } = useParams();
  // The box statement or list that opened this voucher, when one did.
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/treasury';
  const context = useTreasuryContext();
  const query = useTreasuryQuery<Voucher>(`vouchers/${voucherId}`, undefined, !!voucherId);
  if (!context.allowed || context.scope?.selection?.kind === 'none')
    return <State kind="no-access" />;
  if (!context.enabled || (query.isPending && !query.data)) return <State kind="loading" />;
  // A failed refresh keeps a voucher already on screen, unless the server says it is gone.
  if (!query.data || (query.isError && isRecordGone(query.error)))
    return (
      <div className="space-y-3">
        <Link to={back} className="text-sm font-semibold text-brand-700 hover:underline">
          Back / رجوع
        </Link>
        <State kind="error" retry={() => void query.refetch()} />
      </div>
    );
  const v = query.data;
  const source = voucherSource(v, context.user?.role);
  const decidedBy =
    v.status === 'REJECTED'
      ? ['Rejected by / رفضه', v.rejectedBy?.fullName]
      : ['Confirmed by / المستلم', v.confirmedBy?.fullName];
  return (
    <div className="document-route space-y-4">
      <DocumentPrintStyles />
      <div className="no-print mx-auto max-w-[210mm] space-y-3">
        {query.isError && <RefreshFailed onRetry={() => void query.refetch()} />}
        <DetailHeader
          backTo={back}
          backLabel="Back / رجوع"
          title={
            <>
              Treasury voucher / سند صندوق <bdi dir="ltr">{v.number}</bdi>
            </>
          }
          status={<Status status={v.status} />}
          subtitle={
            <>
              <Money value={v.amount} currency={v.currency} />
              {' · '}
              <bdi dir="auto">{v.branch.name}</bdi>
              {' · '}
              {typeLabels[v.type]}
            </>
          }
          actions={<DocumentActions fileName={`${v.number}.pdf`} />}
        />
        <dl className="flex flex-wrap gap-x-8 gap-y-2 rounded-xl border border-slate-200 bg-white/85 p-4 text-sm">
          {[
            ['From box / من صندوق', v.fromBox?.name],
            ['To box / إلى صندوق', v.toBox?.name],
            ['Recorded by / المسجّل', v.createdBy.fullName],
            ...(decidedBy[1] ? [decidedBy] : []),
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="user-text break-words font-medium">
                <bdi dir="auto">{value ?? '—'}</bdi>
              </dd>
            </div>
          ))}
          <div className="min-w-0">
            <dt className="text-xs text-slate-500">Source / المصدر</dt>
            <dd className="font-medium">
              {source.to ? (
                <Link className="text-brand-700 underline" to={source.to}>
                  {source.label}
                </Link>
              ) : (
                source.label
              )}
            </dd>
          </div>
        </dl>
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
