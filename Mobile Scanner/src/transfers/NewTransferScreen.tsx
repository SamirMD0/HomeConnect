import { useCallback, useRef, useState } from 'react';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Check, ScanLine, Search, Send, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, DockedBar, InlineError, PrimaryButton } from '../kit';
import { ProductPicker } from '../sales/ProductPicker';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { takeScanned } from '../repairs/scan-handoff';
import { QuantityStepper } from '../stock/QuantityStepper';
import { NeedsCloud } from './TransferParts';
import { queueTransfer } from './transfer-actions';
import { addLine, createPayload, type NewLine } from './transfer-model';
import { useTransfers } from './useTransfers';

/** A transfer from the selected branch: the PC only lets stock leave the branch you are working in. */
export function NewTransferScreen() {
  return (
    <NeedsCloud title="New transfer">
      <NewTransfer />
    </NeedsCloud>
  );
}

function NewTransfer() {
  const router = useRouter(),
    colors = useColors(),
    session = useSession(),
    { height } = useWindowDimensions();
  const params = useLocalSearchParams<{ productId?: string; productName?: string }>();
  const query = useTransfers();
  const [toBranchId, setTo] = useState('');
  const [lines, setLines] = useState<NewLine[]>(() => (params.productId ? [{ productId: params.productId, name: params.productName ?? 'Product', quantity: 1 }] : []));
  const [notes, setNotes] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const add = (product: { id: string; name: string }) => setLines((current) => addLine(current, product));
  const destinations = (query.data?.branches ?? []).filter((branch) => branch.id !== query.branchId);

  // A product scanned with the phone's scanner comes back here.
  useFocusEffect(
    useCallback(() => {
      const scanned = takeScanned('transfer');
      if (scanned) add(scanned);
    }, [])
  );

  const save = async (sendNow: boolean) => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = createPayload({ fromBranchId: query.branchId, toBranchId, lines, notes });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, sendNow }, randomUUID);
      const to = destinations.find((branch) => branch.id === toBranchId)?.name ?? 'branch';
      const rows = await queueTransfer(submission.current.key, payload, `${session.branch.selected?.name ?? ''} → ${to}`, sendNow);
      setQueued(rows.map((row) => row.id));
    } catch (failure) {
      if (failure instanceof PartialQueueError) setQueued(failure.rows.map((row) => row.id));
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (queued)
    return (
      <>
        <Stack.Screen options={{ title: 'New transfer' }} />
        <View className="flex-1 bg-background">
          <ScrollView contentContainerClassName="gap-3 px-4 pt-4">
            {error ? <InlineError message={error} /> : null}
            {queued.map((row) => (
              <OutboxStatus key={row} id={row} />
            ))}
          </ScrollView>
          <DockedBar>
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        </View>
      </>
    );

  return (
    <>
      <Stack.Screen options={{ title: 'New transfer' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <Text className="font-sans-bold text-lg" style={{ writingDirection: 'auto', textAlign: 'left' }}>{`From ${session.branch.selected?.name ?? ''}`}</Text>
          {destinations.length ? (
            <ChoiceChips label="To" options={destinations.map((branch) => ({ value: branch.id, label: branch.name }))} value={toBranchId} onChange={setTo} />
          ) : (
            <Text className="text-sm text-muted-foreground">{query.data ? 'No other branch' : 'Waiting for the shop PC'}</Text>
          )}
          {lines.length ? (
            <View className="overflow-hidden rounded-2xl border border-border bg-card">
              {lines.map((line, index) => (
                <View key={line.productId} className={index ? 'gap-2 border-t border-border px-4 py-3' : 'gap-2 px-4 py-3'}>
                  <View className="flex-row items-center gap-2">
                    <Text className="min-w-0 flex-1 font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{line.name}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${line.name}`}
                      onPress={() => setLines((current) => current.filter((item) => item.productId !== line.productId))}
                      className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                      <X size={18} color={colors.foreground} />
                    </Pressable>
                  </View>
                  <QuantityStepper size="compact" min={1} label={`Quantity, ${line.name}`} value={line.quantity}
                    onChange={(quantity) => setLines((current) => current.map((item) => (item.productId === line.productId ? { ...item, quantity } : item)))} />
                </View>
              ))}
            </View>
          ) : null}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <PrimaryButton testID="transfer-scan" label="Scan" icon={ScanLine} variant="outline"
                onPress={() => router.push({ pathname: '/scan', params: { purpose: 'transfer' } })} />
            </View>
            <View className="flex-1">
              <PrimaryButton testID="transfer-add" label="Add product" icon={Search} variant="outline" onPress={() => setPicking(true)} />
            </View>
          </View>
          <AppInput label="Notes" multiline value={notes} onChangeText={setNotes} />
          {error ? <InlineError message={error} /> : null}
          <PrimaryButton testID="transfer-draft" label="Save draft" variant="outline" loading={saving} onPress={() => void save(false)} />
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="transfer-send-now" label="Send now" icon={Send} loading={saving} onPress={() => void save(true)} />
        </DockedBar>
      </View>
      <BottomSheet title="Products" visible={picking} onClose={() => setPicking(false)}>
        {picking ? (
          <View style={{ height: Math.round(height * 0.6) }}>
            <ProductPicker onSelect={(product) => { add(product); setPicking(false); }} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}
