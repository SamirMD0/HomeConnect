import { useState, type FormEvent } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft } from 'lucide-react';
import { Button, Card, DetailHeader, FactGroup } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import {
  boxRows, ExtrasGate, FiguresFailed, FormLayout, LeaveAsk, NeedsBranch, NoteInput, ReadProblem, SaveError, Summary, useBackTo,
} from './extras-page';
import { Money, State, Status, VoucherLink } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { ExchangeStatus, GainLoss } from './CurrencyExchangesPage';
import type { CashBox } from './types';
import type { CurrencyExchangeRecord } from './extras-types';

const LIST = '/treasury/exchanges';

export function ExchangeDetailPage() {
  const { exchangeId = '' } = useParams();
  return (
    <ExtrasGate>
      <Detail key={exchangeId} id={exchangeId} />
    </ExtrasGate>
  );
}

function Detail({ id }: { id: string }) {
  const context = useTreasuryContext();
  const back = useBackTo(LIST);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const query = useTreasuryQuery<CurrencyExchangeRecord>(`currency-exchanges/${id}`);
  const mutation = useTreasuryMutation();
  const row = query.data;
  const retry = () => void query.refetch();
  const backLink = { to: back.to, label: 'Exchanges / الصرف' };
  const showReverse = (open: boolean) => {
    mutation.reset();
    setParams(open ? { action: 'reverse' } : {}, { replace: true, state: location.state });
  };
  if (!row)
    return (
      <>
        <DetailHeader backTo={back.to} backLabel={backLink.label} title="Currency exchange / صرف العملات" />
        {query.error ? <ReadProblem error={query.error} retry={retry} back={backLink} /> : <State kind="loading" />}
      </>
    );
  const canReverse = context.canWrite && !row.reversedAt;
  const reversing = canReverse && params.get('action') === 'reverse';
  return (
    <>
      <DetailHeader
        backTo={back.to}
        backLabel={backLink.label}
        title="Currency exchange / صرف العملات"
        status={<ExchangeStatus row={row} />}
        actions={
          canReverse && !reversing ? (
            <Button variant="secondary" onClick={() => showReverse(true)}>
              Reverse both / عكس السندين
            </Button>
          ) : undefined
        }
      />
      {query.error && <RefreshFailed onRetry={retry} />}
      {!context.canWrite && <NeedsBranch />}
      {reversing ? (
        <Reverse row={row} mutation={mutation} close={() => showReverse(false)} refresh={retry} />
      ) : (
        <SaveError error={mutation.error} />
      )}
      <ExchangeDetail exchange={row} />
    </>
  );
}

export function ExchangeDetail({ exchange: row }: { exchange: CurrencyExchangeRecord }) {
  return (
    <div className="space-y-4">
      <Card dense className="grid items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
        <div>
          <p className="user-text mb-1 text-sm text-slate-600" dir="auto">{row.fromBox.name}</p>
          <Money value={row.fromAmount} currency={row.fromCurrency} className="text-xl" />
        </div>
        <ArrowRightLeft className="h-6 w-6 text-brand-600 rtl:rotate-180" aria-hidden="true" />
        <div>
          <p className="user-text mb-1 text-sm text-slate-600" dir="auto">{row.toBox.name}</p>
          <Money value={row.toAmount} currency={row.toCurrency} className="text-xl" />
        </div>
      </Card>
      <FactGroup
        title="Exchange / العملية"
        facts={[
          { label: 'Date / التاريخ', value: <bdi>{treasuryDate(row.businessDate)}</bdi> },
          { label: 'Recorded by / سجّله', value: <bdi>{row.createdBy.fullName}</bdi> },
          { label: 'Actual rate / السعر الفعلي', value: <><bdi>{row.rateUsed}</bdi> LBP / USD</> },
          { label: 'Official rate of the day / السعر الرسمي لليوم', value: <><bdi>{row.officialRate}</bdi> LBP / USD</> },
          { label: 'Exchange gain or loss / ربح أو خسارة الصرف', value: <GainLoss value={row.gainUsd} /> },
          { label: 'Note / الملاحظة', value: <bdi>{row.reason}</bdi> },
          ...(row.reversedAt ? [{ label: 'Reversal note / ملاحظة العكس', value: <bdi>{row.reversalReason}</bdi> }] : []),
        ]}
      />
      <Card dense className="space-y-3">
        <h2 className="text-base font-semibold">Linked vouchers / السندات المرتبطة</h2>
        {row.vouchers.map((voucher) => (
          <div key={voucher.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
            <div>
              <VoucherLink id={voucher.id}>{voucher.number}</VoucherLink>
              <p className="mt-1 text-xs text-slate-600">
                {voucher.type === 'REVERSAL' ? 'Reversal / عكس' : voucher.sourceDirection === 'OUT' ? 'Payment / صرف' : 'Receipt / قبض'}{' '}
                · <bdi>{treasuryDate(voucher.businessDate)}</bdi>
              </p>
            </div>
            <Money value={voucher.amount} currency={voucher.currency} />
            <Status status={voucher.status} />
          </div>
        ))}
      </Card>
    </div>
  );
}

function Reverse({ row, mutation, close, refresh }: {
  row: CurrencyExchangeRecord;
  mutation: ReturnType<typeof useTreasuryMutation>;
  close: () => void;
  refresh: () => void;
}) {
  const once = useSingleSubmit();
  const [reason, setReason] = useState('');
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const box = (id: string) => boxes.data?.find((item) => item.id === id);
  const leave = useLeaveWarning(Boolean(reason), undefined, true);
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    try {
      await mutation.mutateAsync({ path: `currency-exchanges/${row.id}/reverse`, body: { reason } });
      close();
    } catch {
      // Someone else may have reversed it: read it again before the next try.
      refresh();
      void boxes.refetch();
    }
  });
  return (
    <form onSubmit={submit}>
      <FormLayout
        summary={
          <>
            <Summary
              rows={[
                ['Money back / يعود', <Money key="b" value={row.fromAmount} currency={row.fromCurrency} />],
                ...boxRows(box(row.fromBoxId), row.fromAmount, 'in'),
                ['Money out / خارج', <Money key="o" value={row.toAmount} currency={row.toCurrency} />],
                ...boxRows(box(row.toBoxId), row.toAmount, 'out'),
              ]}
            />
            {boxes.isError && <FiguresFailed retry={() => void boxes.refetch()} />}
          </>
        }
      >
      <Card dense className="space-y-3">
        <h2 className="text-base font-semibold">Reverse both sides / عكس السندين</h2>
        <p className="text-sm text-slate-600">
          <Money value={row.toAmount} currency={row.toCurrency} /> leaves <bdi>{row.toBox.name}</bdi> and{' '}
          <Money value={row.fromAmount} currency={row.fromCurrency} /> returns to <bdi>{row.fromBox.name}</bdi>. The original amounts and rates stay in the history. / يُعكس طرفا العملية معاً.
        </p>
        <NoteInput value={reason} onChange={setReason} />
      </Card>
      <SaveError error={mutation.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="lg" disabled={mutation.isPending} onClick={() => leave.ask(close)}>
          Cancel / إلغاء
        </Button>
        <Button type="submit" size="lg" variant="danger" isLoading={mutation.isPending}>
          Reverse exchange / تأكيد العكس
        </Button>
      </div>
      </FormLayout>
      <LeaveAsk leave={leave} />
    </form>
  );
}
