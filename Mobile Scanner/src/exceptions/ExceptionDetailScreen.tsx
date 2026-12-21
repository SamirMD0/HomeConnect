import { useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Check, PackageCheck, PackageX } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, DockedBar, InfoRows, InlineError, PrimaryButton, StatusPill, displayDate } from '../kit';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { NeedsCloud } from '../transfers/TransferParts';
import { queueClose } from './exception-actions';
import { canCloseMissing, closePayload, exceptionPill, type ExceptionRecord } from './exception-model';
import { useExceptions } from './useExceptions';

/** One entry with its history. An admin phone closes a Missing entry as found or lost; "it was a sale" is on the PC. */
export function ExceptionDetailScreen() {
  return (
    <NeedsCloud title="Stock exception">
      <Detail />
    </NeedsCloud>
  );
}

function Detail() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useExceptions();
  const row = query.data?.find((item) => item.id === id);
  if (!query.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  if (!row) return <EmptyState title="Stock exception" message="This entry is not on this phone." />;
  return <Entry row={row} role={query.role} branchId={query.branchId} />;
}

function Entry({ row, role, branchId }: { row: ExceptionRecord; role: string; branchId: string }) {
  const [closing, setClosing] = useState<'FOUND' | 'LOST' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  const pill = exceptionPill(row);
  const closable = canCloseMissing(row, role, branchId) && !queued.length;
  const close = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = closePayload(row, closing, note, role, branchId);
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      const queuedRow = await queueClose(submission.current.key, payload, `${row.quantity} × ${row.name}`);
      setQueued((current) => [...current, queuedRow.id]);
      setClosing(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: row.kind === 'MISSING' ? 'Missing' : 'Not sellable' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text accessibilityRole="header" className="min-w-0 flex-1 font-sans-bold text-xl" style={{ writingDirection: 'auto', textAlign: 'left' }}>{row.name}</Text>
              <StatusPill label={pill.label} tone={pill.tone} />
            </View>
            <Text className="text-[13px] text-muted-foreground">{[productCode(row), row.branchName].filter(Boolean).join(' · ')}</Text>
            {queued.map((id) => <OutboxStatus key={id} id={id} />)}
          </View>
          <InfoRows rows={[
            ['Units', `${row.quantity}`],
            ['Reason', row.reason],
            ['Notes', row.notes],
            ['Reported', row.source === 'IMPORT' ? `From import · ${displayDate(row.reportedAt)}` : [displayDate(row.reportedAt), row.reportedByName].join(' · ')],
            ['Age', row.open ? `${row.ageDays} ${row.ageDays === 1 ? 'day' : 'days'}` : null],
            ['Closed', row.closedAt ? [row.closeReasonLabel, displayDate(row.closedAt), row.closedByName].filter(Boolean).join(' · ') : null],
            ['Sale', row.salesOrderNumber],
            ['Close note', row.closeNote],
          ]} />
          <View className="gap-2">
            <Text className="font-sans-semibold text-sm text-muted-foreground">History</Text>
            {row.events.map((event) => (
              <View key={event.id} className="gap-0.5 rounded-xl border border-border bg-card px-3 py-2">
                <Text className="text-sm">{`${event.statusLabel} · ${event.byName}`}</Text>
                <Text className="text-xs text-muted-foreground">{displayDate(event.at)}</Text>
                {event.note ? <Text className="text-xs text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>{event.note}</Text> : null}
              </View>
            ))}
          </View>
          {row.kind === 'MISSING' && row.open && role !== 'ADMIN' ? <Text className="text-sm text-muted-foreground">An admin checks and closes missing entries.</Text> : null}
          {row.kind === 'NOT_SELLABLE' && row.open ? <Text className="text-sm text-muted-foreground">Status changes are made on the PC.</Text> : null}
          {closable ? <Text className="text-xs text-muted-foreground">If it was a sale, close it on the PC with the sale.</Text> : null}
          {!closing && error ? <InlineError message={error} /> : null}
        </ScrollView>
        {closable ? (
          <DockedBar>
            <PrimaryButton testID="exception-found" label="Found" icon={PackageCheck} tone="success" onPress={() => { setError(''); setClosing('FOUND'); }} />
            <PrimaryButton testID="exception-lost" label="Lost" icon={PackageX} tone="danger" variant="outline" onPress={() => { setError(''); setClosing('LOST'); }} />
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet title={closing === 'LOST' ? 'Close as lost' : 'Close as found'} visible={Boolean(closing)} onClose={() => setClosing(null)}>
        <View className="gap-3">
          <Text className="text-sm text-muted-foreground">
            {row.heldQuantity === 0 ? 'This entry came from an import: closing it moves no stock.'
              : closing === 'LOST' ? `${row.heldQuantity} units are written off as a stock loss.` : `${row.heldQuantity} units go back to sellable stock.`}
          </Text>
          <AppInput label="Note" testID="exception-close-note" value={note} onChangeText={setNote} maxLength={2000} />
          {error ? <InlineError message={error} /> : null}
          <PrimaryButton testID="exception-close-confirm" label={closing === 'LOST' ? 'Close as lost' : 'Close as found'} icon={Check} tone={closing === 'LOST' ? 'danger' : 'success'} loading={saving} onPress={() => void close()} />
        </View>
      </BottomSheet>
    </>
  );
}
