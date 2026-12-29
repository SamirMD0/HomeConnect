import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Card, DetailHeader } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import {
  amountError, balanceAfter, DateInput, ExtrasGate, FieldError, FormActions, FormLayout, LeaveAsk,
  NeedsBranch, NoteInput, ReadProblem, SaveError, Summary, useBackTo,
} from './extras-page';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { CashBox, Currency } from './types';
import type { CurrencyExchangeRecord } from './extras-types';

const LIST = '/treasury/exchanges';

export function ExchangeNewPage() {
  const context = useTreasuryContext();
  return (
    <ExtrasGate>
      <ExchangeForm key={context.key[3] ?? ''} />
    </ExtrasGate>
  );
}

function ExchangeForm() {
  const context = useTreasuryContext();
  const navigate = useNavigate();
  const location = useLocation();
  const back = useBackTo(LIST);
  const today = todayAsBusinessDate();
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  // One key for this form, so a retry after a lost answer cannot post it twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const [businessDate, setBusinessDate] = useState(today);
  const [fromBoxId, setFromBoxId] = useState('');
  const [toBoxId, setToBoxId] = useState('');
  const [fromAmount, setFromAmount] = useState('');
  const [toAmount, setToAmount] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const leave = useLeaveWarning(!saved && Boolean(fromBoxId || toBoxId || fromAmount || toAmount || note || businessDate !== today), undefined, true);

  const choices = (boxes.data ?? []).filter((box) => box.isActive && box.kind !== 'CHEQUE_WALLET');
  const fromBox = choices.find((box) => box.id === fromBoxId);
  const toBox = choices.find((box) => box.id === toBoxId);
  const targets = choices.filter((box) => fromBox && box.currency !== fromBox.currency && box.branchId === fromBox.branchId);
  const fromCurrency: Currency = fromBox?.currency ?? 'USD';
  const toCurrency: Currency = toBox?.currency ?? (fromCurrency === 'USD' ? 'LBP' : 'USD');
  const fromError = amountError(fromAmount, fromCurrency);
  const toError = amountError(toAmount, toCurrency);
  const fromAfter = fromBox && balanceAfter(fromBox.spendableBalance, fromAmount, fromCurrency, 'out');
  const toAfter = toBox && balanceAfter(toBox.balance, toAmount, toCurrency, 'in');
  const rate = !fromError && !toError && fromBox && toBox
    ? Number(fromCurrency === 'LBP' ? fromAmount : toAmount) / Number(fromCurrency === 'USD' ? fromAmount : toAmount)
    : null;
  const errors = {
    date: businessDate ? '' : 'Choose a date / اختر التاريخ',
    from: fromBox ? '' : 'Choose where the money comes from / اختر المصدر',
    to: toBox ? '' : 'Choose where the money goes / اختر الوجهة',
    fromAmount: fromError,
    toAmount: toError,
  };

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!context.canWrite || Object.values(errors).some(Boolean)) return;
    try {
      const record = (await mutation.mutateAsync({
        path: 'currency-exchanges',
        body: { fromBoxId, toBoxId, fromAmount, toAmount, businessDate, reason: note, requestId },
      })) as CurrencyExchangeRecord;
      setSaved(true);
      navigate(`${LIST}/${record.id}`, { replace: true, state: location.state });
    } catch {
      void boxes.refetch();
    }
  });

  const header = <DetailHeader backTo={back.to} backLabel="Exchanges / الصرف" title="Record exchange / تسجيل صرف" />;
  if (!boxes.data)
    return (
      <>
        {header}
        {boxes.error ? (
          <ReadProblem error={boxes.error} retry={() => void boxes.refetch()} back={{ to: back.to, label: 'Exchanges / الصرف' }} />
        ) : (
          <State kind="loading" />
        )}
      </>
    );
  return (
    <>
      {header}
      {!context.canWrite && <NeedsBranch />}
      {boxes.error && <RefreshFailed onRetry={() => void boxes.refetch()} />}
      <form onSubmit={submit} noValidate>
        <FormLayout
          summary={
            <Summary
              rows={[
                ['Paid out / المصروف', fromBox && !fromError ? <Money key="a" value={fromAmount} currency={fromCurrency} /> : null],
                ['Received / المقبوض', toBox && !toError ? <Money key="b" value={toAmount} currency={toCurrency} /> : null],
                ['Actual rate / السعر الفعلي', rate ? <bdi key="r">{rate.toLocaleString('en-US', { maximumFractionDigits: 2 })} LBP / USD</bdi> : null],
                ['Branch / الفرع', fromBox?.branch.name],
                [`${fromBox?.name ?? 'Source / المصدر'} — spendable now / المتاح`, fromBox ? <Money key="c" value={fromBox.spendableBalance} currency={fromCurrency} /> : null],
                ['Spendable after / المتاح بعد', fromAfter ? <Money key="d" value={fromAfter} currency={fromCurrency} className={fromAfter.startsWith('-') ? 'text-amber-700' : ''} /> : null],
                [`${toBox?.name ?? 'Target / الوجهة'} — now / الآن`, toBox ? <Money key="e" value={toBox.balance} currency={toCurrency} /> : null],
                ['After / بعد', toAfter ? <Money key="f" value={toAfter} currency={toCurrency} /> : null],
              ]}
            />
          }
        >
          <Card dense className="space-y-4">
            <DateInput label="Business date / التاريخ" value={businessDate} onChange={setBusinessDate} />
            <FieldError message={tried ? errors.date : ''} />
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <div className="space-y-1">
                <Field label="From box / من صندوق">
                  <select className={fieldClass} value={fromBoxId} onChange={(event) => { setFromBoxId(event.target.value); setToBoxId(''); }}>
                    <option value="">Choose source / اختر المصدر</option>
                    {choices.map((box) => (
                      <option key={box.id} value={box.id}>{box.name} · {box.currency}</option>
                    ))}
                  </select>
                </Field>
                <FieldError message={tried ? errors.from : ''} />
              </div>
              <div className="space-y-1">
                <Field label={`Amount paid out / المبلغ المصروف ${fromBox?.currency ?? ''}`}>
                  <input className={fieldClass} inputMode="decimal" value={fromAmount} onChange={(event) => setFromAmount(event.target.value.trim())} />
                </Field>
                <FieldError message={tried || fromAmount ? fromError : ''} />
              </div>
              <div className="space-y-1">
                <Field label="To box / إلى صندوق">
                  <select className={fieldClass} value={toBoxId} disabled={!fromBox} onChange={(event) => setToBoxId(event.target.value)}>
                    <option value="">Choose target / اختر الوجهة</option>
                    {targets.map((box) => (
                      <option key={box.id} value={box.id}>{box.name} · {box.currency}</option>
                    ))}
                  </select>
                </Field>
                <FieldError message={tried ? errors.to : ''} />
                {fromBox && !targets.length && (
                  <p className="text-sm text-amber-700">No box in the other currency in this branch. / لا صندوق بالعملة الأخرى.</p>
                )}
              </div>
              <div className="space-y-1">
                <Field label={`Amount received / المبلغ المقبوض ${toBox?.currency ?? ''}`}>
                  <input className={fieldClass} inputMode="decimal" value={toAmount} onChange={(event) => setToAmount(event.target.value.trim())} />
                </Field>
                <FieldError message={tried || toAmount ? toError : ''} />
              </div>
            </div>
            <p className="text-sm text-slate-600">
              The actual rate comes from these two amounts. The official rate and USD gain or loss are saved with the exchange. / يُحسب السعر الفعلي من المبلغين ويُحفظ السعر الرسمي والربح أو الخسارة.
            </p>
            <NoteInput value={note} onChange={setNote} />
          </Card>
          <SaveError error={mutation.error} check={{ to: back.to, label: 'Check the exchange list / تحقق من سجل الصرف' }} />
          <FormActions to={back.to} saving={mutation.isPending} disabled={!context.canWrite} label="Post exchange / تسجيل الصرف" />
        </FormLayout>
      </form>
      <LeaveAsk leave={leave} />
    </>
  );
}
