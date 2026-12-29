import { useRef, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Check, RotateCcw } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, InfoRows, InlineError, PrimaryButton, RowGroup, SectionHeader, StatusPill, displayDate } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { NeedsCloud } from '../transfers/TransferParts';
import { queueReverse, queueReview } from './return-actions';
import {
  canReverse, conditionLabel, refundLabel, returnList, reversePayload, reviewedPayload,
  type ReturnRecord, type ReturnRequestRecord,
} from './return-model';
import { askedPlace } from './return-model';
import { useWarehouses } from '../warehouses/WarehouseParts';
import { returnMoney } from './ReturnParts';
import { useReturns } from './useReturns';

/** One posted return, or one return request: what the PC sent, and the admin's follow-ups. */
export function ReturnDetailScreen() {
  return (
    <NeedsCloud title="Return">
      <Detail />
    </NeedsCloud>
  );
}

function Detail() {
  const { id = '', kind = 'return' } = useLocalSearchParams<{ id: string; kind?: string }>();
  const query = useReturns();
  if (!query.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  const record = kind === 'request' ? undefined : query.data.returns.find((row) => row.id === id);
  const request = record ? undefined : query.data.requests.find((row) => row.id === id);
  if (record) return <Posted record={record} approver={query.data.approver} />;
  if (request) return <Request request={request} />;
  return <EmptyState title="Return" message="This return is not on this phone." />;
}

function Posted({ record, approver }: { record: ReturnRecord; approver: boolean }) {
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [recovered, setRecovered] = useState<'yes' | 'no' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  const item = returnList([record], [])[0]!;
  const label = `${record.returnNumber} · ${returnMoney(record.totalIncVat, record.currency)}`;
  const toReview = approver && record.status === 'POSTED' && record.reviewStatus === 'PENDING_REVIEW' && !queued.length;
  const reversible = approver && canReverse(record) && !queued.length;
  const run = async (build: () => unknown, send: (key: string, value: any) => Promise<{ id: string }>) => {
    if (saving) return;
    setError('');
    let value: unknown;
    try {
      value = build();
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, value, randomUUID);
      const row = await send(submission.current.key, value);
      setQueued((current) => [...current, row.id]);
      setReversing(false);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: record.returnNumber }} />
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        <View className="flex-row items-center justify-between gap-2">
          <Text accessibilityRole="header" className="min-w-0 flex-1 font-sans-bold text-xl" style={{ writingDirection: 'auto', textAlign: 'left' }}>{record.customer?.name ?? 'Walk-in customer'}</Text>
          <StatusPill label={item.label} tone={item.tone} />
        </View>
        {queued.map((row) => <OutboxStatus key={row} id={row} />)}
        <SectionHeader title={`Items · ${record.lines.length}`} />
        <RowGroup>
          {record.lines.map((line) => (
            <View key={line.id} className="gap-0.5 px-4 py-3">
              <View className="flex-row items-start justify-between gap-3">
                <Text className="min-w-0 flex-1 font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{line.name}</Text>
                <Text className="font-sans-bold text-base">{returnMoney(line.totalIncVat, record.currency)}</Text>
              </View>
              <Text className="text-[13px] text-muted-foreground">{[`${line.quantity} of ${line.soldQuantity}`, conditionLabel(line.stockDisposition), line.conditionNote].filter(Boolean).join(' · ')}</Text>
            </View>
          ))}
        </RowGroup>
        <InfoRows rows={[
          ['Return', record.returnNumber], ['Sale', record.salesOrder.orderNumber], ['Date', displayDate(record.returnDate)],
          ['Posted by', [record.processedByName, record.processedByRole].filter(Boolean).join(' · ')],
          ['Total', returnMoney(record.totalIncVat, record.currency)],
          ['Refund', refundLabel(record.refundMethod)],
          ['Paid back', record.cashRefund ? returnMoney(record.cashRefund.amount, record.cashRefund.currency) : record.storeCredit ? `${returnMoney(record.storeCredit.amount, record.storeCredit.currency)} store credit` : null],
          ['Off the balance', Number(record.receivableReliefAmount) ? returnMoney(record.receivableReliefAmount, record.currency) : null],
          ['Why', record.reason],
          ['Reviewed', record.reviewStatus === 'REVIEWED' ? [record.reviewedByName, record.reviewedAt ? displayDate(record.reviewedAt) : null].filter(Boolean).join(' · ') : record.reviewStatus === 'PENDING_REVIEW' ? 'Waiting for an admin' : null],
          ['Window override', record.windowOverride ? record.windowOverrideReason ?? 'Yes' : null],
          ['Reversed by', record.reversal?.returnNumber], ['Reverses', record.reversesReturn?.returnNumber],
        ]} />
        {error && !reversing ? <InlineError message={error} /> : null}
        {toReview ? <PrimaryButton testID="return-reviewed" label="Mark as reviewed" icon={Check} loading={saving} onPress={() => void run(() => reviewedPayload(record.id), (key, value) => queueReview(key, value, label))} /> : null}
        {reversible ? <PrimaryButton testID="return-reverse" label="Reverse this return" icon={RotateCcw} variant="outline" onPress={() => { setError(''); setReversing(true); }} /> : null}
      </ScrollView>
      <BottomSheet title="Reverse return" visible={reversing} onClose={() => setReversing(false)}>
        <View className="gap-3">
          <AppInput label="Note (optional)" testID="return-reverse-reason" value={reason} onChangeText={setReason} />
          {record.cashRefund ? (
            <>
              <ChoiceChips label="Was the cash paid back to the shop?" options={[{ value: 'yes', label: 'Yes, recovered' }, { value: 'no', label: 'No' }]} value={recovered} onChange={setRecovered} />
              {recovered === 'no' ? <AppInput label="Who holds the cash? (optional)" testID="return-reverse-note" value={note} onChangeText={setNote} /> : null}
            </>
          ) : null}
          {error ? <InlineError message={error} /> : null}
          <PrimaryButton testID="return-reverse-confirm" label="Reverse" icon={RotateCcw} tone="danger" loading={saving}
            onPress={() => void run(() => reversePayload(record, { reason, recovered: recovered === null ? null : recovered === 'yes', note }), (key, value) => queueReverse(key, value, label))} />
        </View>
      </BottomSheet>
    </>
  );
}

function Request({ request }: { request: ReturnRequestRecord }) {
  const item = returnList([], [request])[0]!;
  const warehouses = useWarehouses().data ?? null;
  return (
    <>
      <Stack.Screen options={{ title: request.salesOrder.orderNumber }} />
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        <View className="flex-row items-center justify-between gap-2">
          <Text accessibilityRole="header" className="min-w-0 flex-1 font-sans-bold text-xl" style={{ writingDirection: 'auto', textAlign: 'left' }}>{request.customer?.name ?? 'Walk-in customer'}</Text>
          <StatusPill label={item.label} tone={item.tone} />
        </View>
        {request.status === 'PENDING' ? (
          <View className="gap-1 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <Text className="font-sans-semibold text-sm text-amber-800">Waiting for an admin</Text>
            {request.approvalMessages.map((message) => <Text key={message} className="text-sm text-amber-800">{message}</Text>)}
          </View>
        ) : null}
        <RowGroup>
          {request.lines.map((line, index) => (
            <View key={`${line.productName}-${index}`} className="gap-0.5 px-4 py-3">
              <Text className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{line.productName}</Text>
              <Text className="text-[13px] text-muted-foreground">{[`${line.quantity} back`, conditionLabel(line.stockDisposition), request.status === 'PENDING' ? askedPlace(line, warehouses) : '', line.conditionNote].filter(Boolean).join(' · ')}</Text>
            </View>
          ))}
        </RowGroup>
        <InfoRows rows={[
          ['Sale', request.salesOrder.orderNumber], ['Total', returnMoney(request.totalIncVat, request.currency)],
          ['Refund', request.refundMethod ? refundLabel(request.refundMethod) : null], ['Asked by', `${request.requestedByName} · ${displayDate(request.requestedAt)}`],
          ['Why', request.reason],
          ['Decided by', request.decidedByName ? `${request.decidedByName}${request.decidedAt ? ` · ${displayDate(request.decidedAt)}` : ''}` : null],
          ['Decision note', request.decisionReason], ['Return', request.salesReturn?.returnNumber],
        ]} />
      </ScrollView>
    </>
  );
}
