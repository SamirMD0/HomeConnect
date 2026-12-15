import { useMemo, useRef, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { ArrowLeftRight, Check } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useOutbox } from '../offline/useOutbox';
import { BottomSheet, DockedBar, FormBlock, InfoRows, InlineError, PrimaryButton, RowGroup, StatusPill } from '../kit';
import { AsOf, ChoiceChips, CloudOnly, fundsMoney } from './FundsParts';
import { PartialQueueError, queueHandovers } from './funds-actions';
import { buildHandoverPayloads, cashHeld, CURRENCIES, nextSubmission, receivingBoxes, voucherStatus, type Currency, type HandoverForm, type Submission } from './funds-model';
import { useFunds } from './useFunds';

/** Hand my custody cash to a branch box: one amount per currency, then confirm. */
export function HandoverScreen() {
  return (
    <CloudOnly>
      <Handover />
    </CloudOnly>
  );
}

function Handover() {
  const router = useRouter();
  const funds = useFunds();
  const boxes = funds.data?.boxes ?? [];
  const [form, setForm] = useState<HandoverForm>({ amounts: {}, toBoxIds: {}, note: '' });
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const options = useMemo(() => Object.fromEntries(CURRENCIES.map((currency) => [currency, receivingBoxes(boxes, funds.branchId, currency)])) as Record<Currency, ReturnType<typeof receivingBoxes>>, [boxes, funds.branchId]);
  // Default to the first branch cash box of each currency.
  const toBoxId = (currency: Currency) => form.toBoxIds[currency] ?? options[currency][0]?.id;
  const filled: HandoverForm = { ...form, toBoxIds: Object.fromEntries(CURRENCIES.map((currency) => [currency, toBoxId(currency)])) };
  const context = { boxes, branchId: funds.branchId, userId: funds.userId };

  const review = () => {
    setError('');
    try {
      buildHandoverPayloads(filled, context);
      setReviewing(true);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const send = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const payloads = buildHandoverPayloads(filled, context);
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payloads, randomUUID);
      const names = Object.fromEntries(payloads.map(({ currency, payload }) => [currency, options[currency].find((box) => box.id === payload.toBoxId)?.name]));
      const rows = await queueHandovers(submission.current.key, payloads, names);
      setQueued(rows.map((row) => row.id));
    } catch (failure) {
      if (failure instanceof PartialQueueError) setQueued(failure.rows.map((row) => row.id));
      setError((failure as Error).message);
    } finally {
      setSaving(false);
      setReviewing(false);
    }
  };

  if (queued)
    return (
      <>
        <Stack.Screen options={{ title: 'Hand over' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4">
            {error ? <InlineError message={error} /> : null}
            {queued.map((id) => (
              <View key={id} className="gap-2">
                <OutboxStatus id={id} />
                <HandoverOutcome actionId={id} />
              </View>
            ))}
          </ScrollView>
          <DockedBar>
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        </View>
      </>
    );

  const held = cashHeld(funds.data?.myCash?.response);
  return (
    <>
      <Stack.Screen options={{ title: 'Hand over' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {error ? <InlineError message={error} /> : null}
          {CURRENCIES.map((currency) => {
            const mine = held.find((item) => item.currency === currency);
            return (
              <FormBlock key={currency} title={currency}>
                <Text className="text-xs text-muted-foreground">{`I hold ${fundsMoney(mine?.balance, currency)}`}</Text>
                <AppInput
                  label={`Amount (${currency})`}
                  testID={`handover-amount-${currency}`}
                  keyboardType="decimal-pad"
                  value={form.amounts[currency] ?? ''}
                  onChangeText={(value) => setForm((current) => ({ ...current, amounts: { ...current.amounts, [currency]: value } }))}
                />
                {options[currency].length ? (
                  <ChoiceChips
                    label="To"
                    options={options[currency].map((box) => ({ value: box.id, label: box.name }))}
                    value={toBoxId(currency)}
                    onChange={(id) => setForm((current) => ({ ...current, toBoxIds: { ...current.toBoxIds, [currency]: id } }))}
                  />
                ) : (
                  <Text className="text-sm text-muted-foreground">{`No ${currency} box to receive it in this branch`}</Text>
                )}
              </FormBlock>
            );
          })}
          <AppInput label="Note" value={form.note} onChangeText={(note) => setForm((current) => ({ ...current, note }))} />
          <AsOf at={funds.data?.myCash?.updatedAt} />
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="handover-review" label="Review" icon={ArrowLeftRight} onPress={review} />
        </DockedBar>
      </View>
      <BottomSheet
        visible={reviewing}
        onClose={() => setReviewing(false)}
        title="Hand over"
        footer={<PrimaryButton testID="handover-confirm" label="Confirm" icon={Check} loading={saving} onPress={() => void send()} />}
      >
        <InfoRows
          rows={CURRENCIES.flatMap((currency) => {
            const amount = form.amounts[currency]?.trim();
            if (!amount) return [];
            const to = options[currency].find((box) => box.id === toBoxId(currency))?.name;
            return [[`${fundsMoney(amount.replace(/,/g, ''), currency)}`, to ?? '—'] as [string, string]];
          })}
        />
      </BottomSheet>
    </>
  );
}

/** Pending until the receiving box decides: shows the PC's voucher status once it is back. */
function HandoverOutcome({ actionId }: { actionId: string }) {
  const outbox = useOutbox();
  const funds = useFunds();
  const row = outbox.data?.find((item) => item.id === actionId);
  let voucherId: string | undefined;
  try {
    voucherId = row?.local_status === 'applied' ? JSON.parse(row.result ?? '{}').id : undefined;
  } catch {
    voucherId = undefined;
  }
  const voucher = funds.data?.vouchers.find((item) => item.id === voucherId);
  if (!voucherId) return null;
  const status = voucherStatus(voucher?.status ?? 'PENDING');
  return (
    <RowGroup>
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-sm text-foreground">{voucher?.rejectReason ? `Rejected: ${voucher.rejectReason}` : 'Handover'}</Text>
        <StatusPill label={status.label} tone={status.tone} />
      </View>
    </RowGroup>
  );
}
