import { useRef, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, View } from 'react-native';
import { RotateCcw } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { openLocalDb } from '../offline/expo-db';
import { OutboxStatus } from '../offline/OutboxStatus';
import { DockedBar, InlineError, PrimaryButton, SectionHeader } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { CheckRow } from '../screens/CheckRow';
import { ScanPanel } from '../stock/ScanPanel';
import { QuantityStepper } from '../stock/QuantityStepper';
import { NeedsCloud } from '../transfers/TransferParts';
import { queueReturn, returnLabel } from './return-actions';
import {
  CONDITIONS, REFUND_METHODS, canStartReturn, createReturnPayload, pickScan, pickedUnits, remaining, setCondition, setNote, setPlace, setQuantity,
  type Picks, type RefundMethod, type ReturnableOrder,
} from './return-model';
import { readOrderForReturn } from './return-store';
import { returnMoney } from './ReturnParts';
import { useLookup } from '../lookup/useLookup';
import { PlaceField } from '../stock/PlaceField';
import { placeBlocked, useProductPlaces } from '../stock/places';

/** A return from a sale: scan or step the lines coming back, say their condition and how the customer is paid. */
export function NewReturnScreen() {
  return (
    <NeedsCloud title="Return">
      <Loader />
    </NeedsCloud>
  );
}

function Loader() {
  const { orderId = '' } = useLocalSearchParams<{ orderId: string }>();
  const order = useQuery({ queryKey: ['return-order', orderId], queryFn: async () => readOrderForReturn(await openLocalDb(), orderId), enabled: Boolean(orderId) });
  if (!order.data) return <Text className="p-4 text-sm text-muted-foreground">{order.isFetched ? 'This sale is not on this phone yet.' : 'Not synced yet'}</Text>;
  if (!canStartReturn(order.data)) return <EmptyState title="Return" message="Nothing on this sale can be returned." />;
  return <Form order={order.data} />;
}

function Form({ order }: { order: ReturnableOrder }) {
  const [picks, setPicks] = useState<Picks>({});
  const [refund, setRefund] = useState<RefundMethod | null>(null);
  const [reason, setReason] = useState('');
  const [allowLate, setAllowLate] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  // Scans can arrive faster than a render: they read and write the latest picks here.
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const update = (next: Picks) => {
    picksRef.current = next;
    setPicks(next);
  };
  const { scope, session } = useLookup();
  const isAdmin = session.cloudPairing?.role === 'ADMIN';
  const selected = scope.branchId;
  const branchId = order.branchId ?? selected;
  const placesOf = useProductPlaces(order.items.flatMap((item) => (picks[item.id]?.condition === 'SELLABLE' && item.product ? [{ productId: item.product.id, branchId }] : [])));
  const placeUnknown = order.items.some((item) => picks[item.id]?.condition === 'SELLABLE' && item.product
    && placeBlocked(placesOf(item.product.id, branchId), picks[item.id]!.warehouseId));
  const scan = async (code: string) => {
    const result = pickScan(order, picksRef.current, code);
    setError(result.message ?? '');
    update(result.picks);
    return !result.message;
  };
  const send = async () => {
    if (saving) return;
    if (placeUnknown) {
      setError('Check where the sellable items go.');
      return;
    }
    setError('');
    let payload;
    try {
      payload = createReturnPayload({ order, picks, refundMethod: refund, reason, allowLate: isAdmin && allowLate });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      const row = await queueReturn(submission.current.key, payload, `${order.orderNumber}${order.customer ? ` · ${order.customer.name}` : ''}`);
      setQueued(row.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const units = pickedUnits(picks);
  return (
    <>
      <Stack.Screen options={{ title: `Return · ${order.orderNumber}` }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          {queued ? <OutboxStatus id={queued} /> : null}
          {queued ? null : <ScanPanel onCode={scan} disabled={saving} hint="Scan each item that is coming back" />}
          <SectionHeader title={order.customer?.name ?? 'Walk-in customer'} />
          <View className="overflow-hidden rounded-2xl border border-border bg-card">
            {order.items.map((item, index) => {
              const left = remaining(item);
              const pick = picks[item.id];
              return (
                <View key={item.id} className={index ? 'gap-2 border-t border-border px-4 py-3' : 'gap-2 px-4 py-3'}>
                  <View className="flex-row items-start gap-3">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{item.productNameSnapshot}</Text>
                      <Text className="text-[13px] text-muted-foreground">
                        {[`Sold ${item.quantity}`, item.quantity - left > 0 ? `${item.quantity - left} already returned` : null, item.lineTotalIncVat ? returnMoney(item.lineTotalIncVat, order.currency) : null].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Text className="font-sans-bold text-base" style={{ fontVariant: ['tabular-nums'] }}>{`${pick?.quantity ?? 0} / ${left}`}</Text>
                  </View>
                  {left > 0 && !queued ? (
                    <QuantityStepper size="compact" min={0} label={`Returning, ${item.productNameSnapshot}`} value={pick?.quantity ?? 0}
                      onChange={(value) => update(setQuantity(order, picksRef.current, item.id, value))} />
                  ) : null}
                  {pick && !queued ? (
                    <View className="gap-2">
                      <ChoiceChips label="Condition" options={CONDITIONS} value={pick.condition} onChange={(value) => update(setCondition(picksRef.current, item.id, value))} />
                      {pick.condition === 'SELLABLE' && item.product ? (
                        <PlaceField places={placesOf(item.product.id, branchId)} value={pick.warehouseId ?? ''} label="Put back in"
                          onChange={(warehouseId) => update(setPlace(picksRef.current, item.id, warehouseId))} />
                      ) : null}
                      <AppInput label="Note" placeholder="Optional" value={pick.note} onChangeText={(value) => update(setNote(picksRef.current, item.id, value))} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
          {queued ? null : (
            <>
              <ChoiceChips label="Pay the customer back" options={REFUND_METHODS.map(({ value, label }) => ({ value, label }))} value={refund} onChange={setRefund} />
              {refund ? <Text className="text-xs text-muted-foreground">{REFUND_METHODS.find((item) => item.value === refund)?.hint}</Text> : null}
              <AppInput label="Note (optional)" placeholder="Why is it coming back?" testID="return-reason" value={reason} onChangeText={setReason} />
              {isAdmin ? <CheckRow checked={allowLate} label="Allow a late return" hint="Tick this if the return period may be over" onPress={() => setAllowLate((value) => !value)} /> : null}
              {error ? <InlineError message={error} /> : null}
              <Text className="text-xs text-muted-foreground">The shop PC decides whether this posts now or waits for an admin, and tells you why.</Text>
            </>
          )}
        </ScrollView>
        {queued ? null : (
          <DockedBar>
            <PrimaryButton testID="return-send" label={units ? `Send return · ${units} ${units === 1 ? 'unit' : 'units'}` : 'Send return'} icon={RotateCcw} loading={saving} onPress={() => void send()} />
          </DockedBar>
        )}
      </View>
    </>
  );
}
