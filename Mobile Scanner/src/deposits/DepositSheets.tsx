import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { depositInvoiceText, invoiceText, type DepositRow } from '@shared/deposits';
import { formatMoney } from '@shared/money-format';
import { lookupGet } from '../api/lookup-http';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Currency, type Submission, type TreasuryBox } from '../funds/funds-model';
import { BottomSheet, displayDate, InfoRows, InlineError, PrimaryButton, SHEET_CLOSE_MS } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { openLocalDb } from '../offline/expo-db';
import { queryKeys } from '../query/keys';
import { saveDeposit } from './deposit-actions';
import { depositView, refundBoxes, refundText, rowActions, rowRequest, type DepositRowAction } from './deposit-model';
import { depositInvoices } from './deposit-reads';

type Step = 'view' | 'use' | 'remove' | 'cancel';
const LABELS: Record<DepositRowAction, string> = {
  use: 'Use on invoice', remove: 'Remove from invoice', cancel: 'Cancel and refund', deliver: 'Mark delivered', convert: 'Convert',
};

/** One deposit: its facts, what can be done with it, and the step chosen. */
export function DepositSheet({ row, busy, onClose }: { row: DepositRow | null; busy: boolean; onClose: () => void }) {
  // The last row stays on screen while the sheet slides away.
  const last = useRef(row);
  if (row) last.current = row;
  const shown = row ?? last.current;
  return shown ? <Sheet key={shown.id} row={shown} visible={Boolean(row)} busy={busy} onClose={onClose} /> : null;
}

function Sheet({ row, visible, busy, onClose }: { row: DepositRow; visible: boolean; busy: boolean; onClose: () => void }) {
  const { client, key, scope, session } = useLookup(), router = useRouter(), queries = useQueryClient();
  const cloud = session.mode === 'cloud', pairing = session.cloudPairing;
  const admin = (cloud ? pairing?.role : session.user?.role) === 'ADMIN';
  const [step, setStep] = useState<Step>('view');
  const [invoiceId, setInvoiceId] = useState<string>(), [boxIds, setBoxIds] = useState<Partial<Record<Currency, string>>>({});
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const submission = useRef<Submission | null>(null);

  const invoices = useQuery({
    queryKey: key('deposit-invoices', { customerId: row.customer.id }), enabled: visible && step === 'use',
    queryFn: () => depositInvoices(client, row.customer.id),
  });
  const boxes = useQuery({
    queryKey: key('deposit-boxes', { cloud, branchId: row.branchId }), enabled: visible && step === 'cancel',
    queryFn: async () => {
      if (!cloud) return lookupGet<TreasuryBox[]>(client, '/treasury/boxes');
      const rows = await (await openLocalDb()).query<{ data: string }>("SELECT data FROM records WHERE entity='treasury_box' AND branch_id=?", [row.branchId]);
      return rows.map((item) => JSON.parse(item.data) as TreasuryBox);
    },
  });

  const close = () => { onClose(); setTimeout(() => { setStep('view'); setInvoiceId(undefined); setBoxIds({}); setError(''); }, SHEET_CLOSE_MS); };
  const late = row.status === 'REFUND_NOT_RECORDED';
  const label = (action: DepositRowAction) => (action === 'cancel' && late ? 'Record the refund' : LABELS[action]);
  const start = (action: DepositRowAction) => {
    if (action !== 'deliver' && action !== 'convert') return setStep(action);
    close();
    setTimeout(() => router.push({ pathname: '/(tabs)/sell/prepaid/[id]', params: { id: row.id } }), SHEET_CLOSE_MS);
  };
  const request = step === 'view' ? null : rowRequest(step, row, { invoiceId, boxes: boxIds });
  const save = async () => {
    if (!request || saving) return;
    setSaving(true); setError('');
    try {
      const { randomUUID } = await import('expo-crypto');
      // One request for one choice: pressing again after a lost connection never pays twice.
      submission.current = nextSubmission(submission.current, request, randomUUID);
      await saveDeposit({ ...request, key: submission.current.key, branchId: row.branchId }, { cloud, client });
      void queries.invalidateQueries({ queryKey: queryKeys.scope(scope) });
      if (cloud) void queries.invalidateQueries({ queryKey: ['cloud-outbox'] });
      close();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const view = depositView(row), refunds = refundText(row);
  const who: [string, string][] = [['Customer', row.customer.name], ['Invoice', depositInvoiceText(row)]];
  const onInvoice = (Number(row.left) - Number(row.free)).toFixed(2);
  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={step === 'view' ? 'Deposit' : label(step)}
      footer={step === 'view' ? undefined : (
        <PrimaryButton testID="deposit-save" label={step === 'use' ? 'Use deposit' : label(step)} tone={step === 'cancel' ? 'danger' : 'brand'} disabled={!request} loading={saving} onPress={() => void save()} />
      )}
    >
      <View className="gap-4">
        {error ? <InlineError message={error} /> : null}
        {step === 'view' ? (
          <>
            <InfoRows rows={[...who, ['Phone', row.customer.phone], ['Deposit', formatMoney(row.amount, row.currency)], ['Left', formatMoney(row.left, row.currency)], ['Date', displayDate(row.date)], ['Status', view.pill.label]]} />
            {busy ? <Text className="text-sm text-muted-foreground">Waiting for the shop PC</Text> : null}
            <View className="gap-2">
              {rowActions(row, { admin, cloud, busy }).map((action) => (
                <PrimaryButton key={action} testID={`deposit-${action}`} size="compact" label={label(action)} variant={action === 'use' ? 'solid' : 'outline'} onPress={() => start(action)} />
              ))}
            </View>
          </>
        ) : null}
        {step === 'use' ? (
          <>
            <InfoRows rows={[who[0]!, ['Available', formatMoney(row.free, row.currency)]]} />
            {invoices.isError ? <InlineError message={invoices.error.message} onRetry={() => void invoices.refetch()} />
              : !invoices.data ? <Text className="text-sm text-muted-foreground">Loading…</Text>
              : invoices.data.length === 0 ? <Text className="text-sm text-muted-foreground">No open invoice. The deposit stays on the account.</Text>
              : <ChoiceChips label="Invoice" options={invoices.data.map((item) => ({ value: item.id, label: `${invoiceText(item)} · ${formatMoney(item.balance, item.currency)} left` }))} value={invoiceId} onChange={setInvoiceId} />}
          </>
        ) : null}
        {step === 'remove' ? <InfoRows rows={[...who, ['Back to account', formatMoney(onInvoice, row.currency)]]} /> : null}
        {step === 'cancel' ? (
          <>
            <InfoRows rows={[...who, ...refunds.map((item): [string, string] => [item.label, item.amount])]} />
            {row.imported ? <Warning>If the old system still shows this credit, the next import brings it back.</Warning> : null}
            {late ? <Warning>Record this only if the money was not already recorded as returned.</Warning> : null}
            {refunds.length === 0 ? <Text className="text-sm text-muted-foreground">Nothing was paid, so no money moves.</Text> : null}
            {boxes.isError ? <InlineError message={boxes.error.message} onRetry={() => void boxes.refetch()} /> : null}
            {boxes.data ? refunds.map(({ currency }) => {
              const options = refundBoxes(boxes.data, { branchId: row.branchId, userId: (cloud ? pairing?.userId : scope.userId) ?? '', currency });
              return options.length
                ? <ChoiceChips key={currency} label={`Pay ${currency} from`} options={options.map((box) => ({ value: box.id, label: box.name }))} value={boxIds[currency]} onChange={(id) => setBoxIds((current) => ({ ...current, [currency]: id }))} />
                : <Text key={currency} className="text-sm text-red-700">{`No open ${currency} box in this branch.`}</Text>;
            }) : null}
          </>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const Warning = ({ children }: { children: string }) => (
  <View className="rounded-2xl border border-amber-200 bg-amber-50 p-3"><Text className="text-sm text-amber-900">{children}</Text></View>
);
