import { useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Ban, Check, PackageCheck, Send } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, DockedBar, InfoRows, InlineError, PrimaryButton, StatusPill, displayDate } from '../kit';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { ScanPanel } from '../stock/ScanPanel';
import { QuantityStepper } from '../stock/QuantityStepper';
import { NeedsCloud } from './TransferParts';
import { queueCancel, queueReceive, queueSend } from './transfer-actions';
import {
  canCancel, canReceive, canSend, cancelPayload, countScan, linePlaces, missingUnits, receivePayload, transferStatus,
  type Counted, type TransferRecord,
} from './transfer-model';
import { useTransfers } from './useTransfers';
import { PlaceField } from '../stock/PlaceField';
import { placeBlocked, takeProblem, useProductPlaces } from '../stock/places';

/** One transfer: send a draft, count and receive what arrived, or cancel. */
export function TransferDetailScreen() {
  return (
    <NeedsCloud title="Transfer">
      <Detail />
    </NeedsCloud>
  );
}

function Detail() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useTransfers();
  const transfer = query.data?.transfers.find((row) => row.id === id);
  if (!query.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  if (!transfer) return <EmptyState title="Transfer" message="This transfer is not on this phone." />;
  return <Transfer transfer={transfer} branchId={query.branchId} role={query.role} />;
}

function Transfer({ transfer, branchId, role }: { transfer: TransferRecord; branchId: string; role: string }) {
  const [counted, setCounted] = useState<Counted>({});
  const [shortReason, setShortReason] = useState('');
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  // Scans can arrive faster than a render: they read and write the latest count here.
  const countedRef = useRef(counted);
  countedRef.current = counted;
  const status = transferStatus(transfer.status);
  const label = `${transfer.number} · ${transfer.fromBranch.name} → ${transfer.toBranch.name}`;
  // Once an action is queued the PC decides; a second one is not offered.
  const receiving = canReceive(transfer, branchId) && !queued.length;
  const sending = canSend(transfer, branchId) && !queued.length;
  const cancellable = canCancel(transfer, branchId, role) && !queued.length;
  const missing = receiving ? missingUnits(transfer, counted) : 0;
  const [places, setPlaces] = useState<Record<string, string>>({});
  // Sending takes from the sending branch's places; receiving fills the receiving branch's.
  const placeBranch = sending ? transfer.fromBranch.id : receiving ? transfer.toBranch.id : '';
  const placesOf = useProductPlaces(placeBranch ? transfer.lines.map((line) => ({ productId: line.productId, branchId: placeBranch })) : []);
  const problemOf = (line: TransferRecord['lines'][number]) => {
    const found = placesOf(line.productId, placeBranch);
    if (sending) return takeProblem(found, places[line.id], line.quantity);
    return receiving && (placeBlocked(found, places[line.id])) ? takeProblem(found, places[line.id], 0) : '';
  };
  const blocked = (sending || receiving) && transfer.lines.some((line) => Boolean(problemOf(line)));

  const scan = async (code: string) => {
    const result = countScan(transfer, countedRef.current, code);
    setError(result.message ?? '');
    countedRef.current = result.counted;
    setCounted(result.counted);
    return !result.message;
  };
  const queue = async (build: () => unknown, run: (key: string, value: any) => Promise<{ id: string }>) => {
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
      const row = await run(submission.current.key, value);
      setQueued((current) => [...current, row.id]);
      setCancelling(false);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const receive = () => blocked ? undefined : void queue(() => receivePayload(transfer, counted, role, shortReason, places), (key, payload) => queueReceive(key, payload, label));
  const send = () => blocked ? undefined : void queue(() => ({ send: transfer.id, places: linePlaces(transfer.lines, places) }), (key, value) => queueSend(key, transfer.id, label, value.places));
  const cancel = () => void queue(() => cancelPayload(transfer, reason, branchId, role), (key, payload) => queueCancel(key, payload, label));

  return (
    <>
      <Stack.Screen options={{ title: transfer.number }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text accessibilityRole="header" className="min-w-0 flex-1 font-sans-bold text-xl" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {`${transfer.fromBranch.name} → ${transfer.toBranch.name}`}
              </Text>
              <StatusPill label={status.label} tone={status.tone} />
            </View>
            {queued.map((row) => (
              <OutboxStatus key={row} id={row} />
            ))}
          </View>
          {receiving ? <ScanPanel onCode={scan} disabled={saving} hint="Scan each unit that arrived" /> : null}
          <View className="overflow-hidden rounded-2xl border border-border bg-card">
            {transfer.lines.map((line, index) => (
              <View key={line.id} className={index ? 'gap-2 border-t border-border px-4 py-3' : 'gap-2 px-4 py-3'}>
                <View className="flex-row items-start gap-3">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{line.name}</Text>
                    <Text className="text-[13px] text-muted-foreground">{productCode(line)}</Text>
                  </View>
                  <Text className="font-sans-bold text-base" style={{ fontVariant: ['tabular-nums'] }}>
                    {receiving ? `${counted[line.id] ?? 0} / ${line.quantity}`
                      : line.receivedQuantity != null && line.receivedQuantity !== line.quantity ? `${line.receivedQuantity} of ${line.quantity}` : line.quantity}
                  </Text>
                </View>
                {receiving ? (
                  <View className="flex-row items-center justify-between gap-2">
                    <QuantityStepper size="compact" min={0} label={`Received, ${line.name}`} value={counted[line.id] ?? 0}
                      onChange={(value) => setCounted((current) => ({ ...current, [line.id]: Math.min(value, line.quantity) }))} />
                    <PrimaryButton testID={`transfer-all-${index}`} label="All" variant="outline" onPress={() => setCounted((current) => ({ ...current, [line.id]: line.quantity }))} />
                  </View>
                ) : null}
                {placeBranch ? (
                  <PlaceField places={placesOf(line.productId, placeBranch)} value={places[line.id] ?? ''} label={sending ? 'Send from' : 'Put in'}
                    onChange={(warehouseId) => setPlaces((current) => ({ ...current, [line.id]: warehouseId }))} />
                ) : null}
                {problemOf(line) && placesOf(line.productId, placeBranch).status === 'ready'
                  ? <Text accessibilityRole="alert" className="text-sm text-destructive">{problemOf(line)}</Text> : null}
              </View>
            ))}
          </View>
          {receiving && missing > 0 && role === 'ADMIN' ? (
            <AppInput label={`Missing ${missing}`} placeholder="Note (optional): what is missing?" testID="transfer-short-reason" value={shortReason} onChangeText={setShortReason} />
          ) : null}
          {!cancelling && error ? <InlineError message={error} /> : null}
          <InfoRows rows={[
            ['Created', [displayDate(transfer.createdAt), transfer.createdByName].filter(Boolean).join(' · ')],
            ['Sent', transfer.sentAt ? [displayDate(transfer.sentAt), transfer.sentByName].filter(Boolean).join(' · ') : null],
            ['Received', transfer.receivedAt ? [displayDate(transfer.receivedAt), transfer.receivedByName].filter(Boolean).join(' · ') : null],
            ['Cancelled', transfer.cancelledAt ? [displayDate(transfer.cancelledAt), transfer.cancelledByName].filter(Boolean).join(' · ') : null],
            ['Short', transfer.shortReason],
            ['Why cancelled', transfer.cancelReason],
            ['Notes', transfer.notes],
          ]} />
          {cancellable ? <PrimaryButton testID="transfer-cancel" label="Cancel transfer" icon={Ban} variant="outline" onPress={() => { setError(''); setCancelling(true); }} /> : null}
        </ScrollView>
        {receiving || sending ? (
          <DockedBar>
            {sending ? <PrimaryButton testID="transfer-send" label="Send" icon={Send} loading={saving} disabled={blocked} onPress={send} /> : null}
            {receiving ? <PrimaryButton testID="transfer-receive" label={missing ? `Receive · ${missing} missing` : 'Receive'} icon={PackageCheck} loading={saving} disabled={blocked} onPress={receive} /> : null}
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet title="Cancel transfer" visible={cancelling} onClose={() => setCancelling(false)}>
        <View className="gap-3">
          <AppInput label="Note (optional)" testID="transfer-cancel-reason" value={reason} onChangeText={setReason} />
          {error ? <InlineError message={error} /> : null}
          <PrimaryButton testID="transfer-cancel-confirm" label="Cancel transfer" icon={Check} loading={saving} onPress={cancel} />
        </View>
      </BottomSheet>
    </>
  );
}
