import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { ExtrasFrame, FormError, QueryState, Refresh } from './ExtrasUI';
import {
  Field,
  fieldClass,
  Money,
  Panel,
  State,
  Status,
  VoucherLink,
  tableClass,
} from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { CashBox } from './types';
import type { CurrencyExchangeRecord } from './extras-types';

export function CurrencyExchangesPage() {
  return (
    <ExtrasFrame
      title="Currency exchange / صرف العملات"
      intro="Move between two currencies at one branch, using the actual amounts exchanged. / حوّل بين عملتين داخل الفرع مع حفظ المبالغ الفعلية وسعر الصرف."
    >
      <ExchangesContent />
    </ExtrasFrame>
  );
}
function ExchangesContent() {
  const context = useTreasuryContext(),
    today = todayAsBusinessDate(),
    [from, setFrom] = useState(`${today.slice(0, 7)}-01`),
    [to, setTo] = useState(today),
    [create, setCreate] = useState(false),
    [detail, setDetail] = useState<CurrencyExchangeRecord>(),
    [reverse, setReverse] = useState<CurrencyExchangeRecord>();
  const [params, setParams] = useSearchParams(),
    rows = useTreasuryQuery<CurrencyExchangeRecord[]>('currency-exchanges', { from, to }),
    boxes = useTreasuryQuery<CashBox[]>('boxes'),
    mutation = useTreasuryMutation();
  const selectedId = params.get('exchange');
  const selected = useTreasuryQuery<CurrencyExchangeRecord>(
    `currency-exchanges/${selectedId}`,
    undefined,
    !!selectedId
  );
  useEffect(() => {
    if (selectedId && selected.data) setDetail(selected.data);
  }, [selectedId, selected.data]);
  function closeDetail() {
    setDetail(undefined);
    if (selectedId) {
      const next = new URLSearchParams(params);
      next.delete('exchange');
      setParams(next, { replace: true });
    }
  }
  return (
    <>
      {selectedId && !detail && (
        <QueryState
          pending={selected.isPending}
          error={selected.error}
          retry={() => void selected.refetch()}
        />
      )}
      <Panel
        title="Exchange history / سجل الصرف"
        action={
          <div className="flex flex-wrap gap-2">
            <Refresh onClick={() => void rows.refetch()} />
            <Button
              size="lg"
              icon={<Plus />}
              disabled={!context.canWrite || !boxes.data}
              onClick={() => setCreate(true)}
            >
              Record exchange / تسجيل صرف
            </Button>
          </div>
        }
      >
        <div className="mb-5 grid gap-4 sm:grid-cols-2">
          <Field label="From / من">
            <input
              type="date"
              className={fieldClass}
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </Field>
          <Field label="To / إلى">
            <input
              type="date"
              className={fieldClass}
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
        </div>
        <QueryState
          pending={rows.isPending || boxes.isPending}
          error={rows.error ?? boxes.error}
          retry={() => {
            void rows.refetch();
            void boxes.refetch();
          }}
        />
        {rows.data &&
          !rows.error &&
          (!rows.data.length ? (
            <State kind="empty" />
          ) : (
            <div
              className="overflow-x-auto"
              role="region"
              aria-label="Currency exchanges / صرف العملات"
              tabIndex={0}
            >
              <table className={tableClass}>
                <thead>
                  <tr>
                    {[
                      'Date / التاريخ',
                      'From / من',
                      'To / إلى',
                      'Gain or loss USD / ربح أو خسارة',
                      'Status / الحالة',
                      'Actions / الإجراءات',
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.data.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <bdi>{treasuryDate(row.businessDate)}</bdi>
                      </td>
                      <td>
                        <p dir="auto" className="mb-1">
                          {row.fromBox.name}
                        </p>
                        <Money value={row.fromAmount} currency={row.fromCurrency} />
                      </td>
                      <td>
                        <p dir="auto" className="mb-1">
                          {row.toBox.name}
                        </p>
                        <Money value={row.toAmount} currency={row.toCurrency} />
                      </td>
                      <td>
                        <Money
                          value={row.gainUsd}
                          currency="USD"
                          className={
                            row.gainUsd.startsWith('-') ? 'text-red-700' : 'text-emerald-700'
                          }
                        />
                      </td>
                      <td>
                        <Status status={row.reversedAt ? 'REVERSED' : 'POSTED'} />
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="secondary" size="lg" onClick={() => setDetail(row)}>
                            View exchange / عرض الصرف
                          </Button>
                          {context.canWrite && !row.reversedAt && (
                            <Button variant="ghost" size="lg" onClick={() => setReverse(row)}>
                              Reverse both / عكس السندين
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </Panel>
      {create && <ExchangeDialog boxes={boxes.data ?? []} onClose={() => setCreate(false)} />}
      {detail && (
        <Modal isOpen size="lg" title="Currency exchange / صرف العملات" onClose={closeDetail}>
          <ExchangeDetail exchange={detail} />
        </Modal>
      )}
      {reverse && (
        <Modal
          isOpen
          title="Reverse both exchange vouchers / عكس سندَي الصرف"
          onClose={() => {
            if (!mutation.isPending) setReverse(undefined);
          }}
        >
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              try {
                await mutation.mutateAsync({
                  path: `currency-exchanges/${reverse.id}/reverse`,
                  body: { reason: String(data.get('reason')) },
                });
                setReverse(undefined);
                closeDetail();
              } catch {
                /* displayed below */
              }
            }}
          >
            <p className="text-sm leading-6 text-slate-600">
              Both sides reverse together. The original amounts and rates stay in the history. /
              يُعكس طرفا العملية معًا وتبقى المبالغ والأسعار الأصلية في السجل.
            </p>
            <Field label="Reason / السبب">
              <textarea name="reason" className={fieldClass} maxLength={1000} required dir="auto" />
            </Field>
            <FormError error={mutation.error} />
            <Button type="submit" variant="danger" size="lg" isLoading={mutation.isPending}>
              Reverse both / عكس السندين
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
export function ExchangeDetail({ exchange: row }: { exchange: CurrencyExchangeRecord }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
        <bdi>{treasuryDate(row.businessDate)}</bdi>
        <Status status={row.reversedAt ? 'REVERSED' : 'POSTED'} />
        <bdi dir="auto">{row.createdBy.fullName}</bdi>
      </div>
      <div className="grid items-center gap-4 rounded-xl border border-brand-200 bg-brand-50/40 p-5 sm:grid-cols-[1fr_auto_1fr]">
        <div>
          <p className="mb-2 text-sm text-slate-600" dir="auto">
            {row.fromBox.name}
          </p>
          <Money value={row.fromAmount} currency={row.fromCurrency} className="text-xl" />
        </div>
        <ArrowRightLeft className="h-6 w-6 text-brand-600" aria-hidden="true" />
        <div>
          <p className="mb-2 text-sm text-slate-600" dir="auto">
            {row.toBox.name}
          </p>
          <Money
            value={row.toAmount}
            currency={row.toCurrency}
            className="text-xl text-emerald-700"
          />
        </div>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-slate-600">Actual rate / السعر الفعلي</dt>
          <dd className="mt-1 font-semibold">
            <bdi>{row.rateUsed}</bdi> LBP / USD
          </dd>
        </div>
        <div>
          <dt className="text-sm text-slate-600">Official rate of the day / السعر الرسمي لليوم</dt>
          <dd className="mt-1 font-semibold">
            <bdi>{row.officialRate}</bdi> LBP / USD
          </dd>
        </div>
        <div>
          <dt className="text-sm text-slate-600">Exchange gain or loss / ربح أو خسارة الصرف</dt>
          <dd className="mt-1">
            <Money value={row.gainUsd} currency="USD" />
          </dd>
        </div>
      </dl>
      <p dir="auto" className="text-sm leading-6">
        {row.reason}
      </p>
      {row.reversalReason && (
        <p className="rounded-lg bg-slate-50 p-3 text-sm" dir="auto">
          {row.reversalReason}
        </p>
      )}
      <div className="space-y-3">
        <h3 className="font-semibold">Linked vouchers / السندات المرتبطة</h3>
        {row.vouchers.map((voucher) => (
          <div
            key={voucher.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
          >
            <div>
              <VoucherLink id={voucher.id}>{voucher.number}</VoucherLink>
              <p className="mt-1 text-xs text-slate-600">
                {voucher.type === 'REVERSAL'
                  ? 'Reversal / عكس'
                  : voucher.sourceDirection === 'OUT'
                    ? 'Payment / صرف'
                    : 'Receipt / قبض'}{' '}
                · <bdi>{treasuryDate(voucher.businessDate)}</bdi>
              </p>
            </div>
            <Money value={voucher.amount} currency={voucher.currency} />
            <Status status={voucher.status} />
          </div>
        ))}
      </div>
    </div>
  );
}
function ExchangeDialog({ boxes, onClose }: { boxes: CashBox[]; onClose: () => void }) {
  const [fromBoxId, setFromBoxId] = useState(''),
    [toBoxId, setToBoxId] = useState(''),
    [requestId] = useState(() => crypto.randomUUID()),
    mutation = useTreasuryMutation();
  const choices = boxes.filter((box) => box.isActive && box.kind !== 'CHEQUE_WALLET'),
    fromBox = choices.find((box) => box.id === fromBoxId),
    toBox = choices.find((box) => box.id === toBoxId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await mutation.mutateAsync({
        path: 'currency-exchanges',
        body: {
          fromBoxId,
          toBoxId,
          fromAmount: String(data.get('fromAmount')),
          toAmount: String(data.get('toAmount')),
          businessDate: String(data.get('businessDate')),
          reason: String(data.get('reason')),
          requestId,
        },
      });
      onClose();
    } catch {
      /* displayed below */
    }
  }
  return (
    <Modal
      isOpen
      title="Record currency exchange / تسجيل صرف عملات"
      size="lg"
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label="Business date / التاريخ">
          <input
            type="date"
            name="businessDate"
            required
            defaultValue={todayAsBusinessDate()}
            className={fieldClass}
          />
        </Field>
        <div className="grid gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
          <Field label="From box / من صندوق">
            <select
              required
              className={fieldClass}
              value={fromBoxId}
              onChange={(event) => {
                setFromBoxId(event.target.value);
                setToBoxId('');
              }}
            >
              <option value="">Choose source / اختر المصدر</option>
              {choices.map((box) => (
                <option key={box.id} value={box.id}>
                  {box.name} · {box.currency}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`Amount paid out / المبلغ المصروف ${fromBox?.currency ?? ''}`}>
            <input
              name="fromAmount"
              required
              inputMode="decimal"
              pattern={fromBox?.currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?'}
              className={fieldClass}
            />
          </Field>
          <Field label="To box / إلى صندوق">
            <select
              required
              className={fieldClass}
              value={toBoxId}
              onChange={(event) => setToBoxId(event.target.value)}
              disabled={!fromBox}
            >
              <option value="">Choose target / اختر الوجهة</option>
              {choices
                .filter(
                  (box) =>
                    fromBox &&
                    box.currency !== fromBox.currency &&
                    box.branchId === fromBox.branchId
                )
                .map((box) => (
                  <option key={box.id} value={box.id}>
                    {box.name} · {box.currency}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={`Amount received / المبلغ المقبوض ${toBox?.currency ?? ''}`}>
            <input
              name="toAmount"
              required
              inputMode="decimal"
              pattern={toBox?.currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?'}
              className={fieldClass}
            />
          </Field>
        </div>
        {fromBox && (
          <p className="text-sm text-slate-600">
            Spendable at source / المتاح في المصدر:{' '}
            <Money value={fromBox.spendableBalance} currency={fromBox.currency} />
          </p>
        )}
        <p className="text-sm leading-6 text-slate-600">
          The actual rate comes from these two amounts. The official rate and USD gain or loss are
          saved with the exchange. / يُحسب السعر الفعلي من المبلغين ويُحفظ السعر الرسمي والربح أو
          الخسارة بالدولار مع العملية.
        </p>
        <Field label="Reason / السبب">
          <textarea name="reason" maxLength={1000} required className={fieldClass} dir="auto" />
        </Field>
        <FormError error={mutation.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="lg" variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel / إلغاء
          </Button>
          <Button
            size="lg"
            type="submit"
            disabled={!fromBox || !toBox}
            isLoading={mutation.isPending}
          >
            Post exchange / تسجيل الصرف
          </Button>
        </div>
      </form>
    </Modal>
  );
}
