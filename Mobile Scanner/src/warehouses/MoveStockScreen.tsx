import { useCallback, useEffect, useRef, useState } from 'react';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Check, ScanLine, Search } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { BottomSheet, DockedBar, InlineError, PrimaryButton } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { OutboxStatus } from '../offline/OutboxStatus';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { takeScanned } from '../repairs/scan-handoff';
import { ProductPicker } from '../sales/ProductPicker';
import { PLACES_FAILED, placeName, usePlaces } from '../stock/places';
import { QuantityStepper } from '../stock/QuantityStepper';
import { englishMessage } from '../stock/stock-logic';
import { moveStockNow } from '../stock/warehouse-api';
import { moveProblem, movePayload, moveSummary, type MoveForm } from './move-model';
import { PendingMoves } from './WarehouseParts';

/** All staff: move pieces between the places of the selected branch. The branch total does not change. */
export function MoveStockScreen() {
  const router = useRouter(),
    client = useLookup(),
    queryClient = useQueryClient(),
    { height } = useWindowDimensions();
  const { session, scope } = client;
  const branchId = scope.branchId;
  const cloud = session.mode === 'cloud';
  const params = useLocalSearchParams<{ productId?: string; productName?: string; from?: string }>();
  const start = (): MoveForm => ({
    product: params.productId ? { id: params.productId, name: params.productName ?? 'Product' } : null,
    from: params.from ?? '', to: null, quantity: 1,
  });
  const [form, setForm] = useState<MoveForm>(start);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ id: string } | null>(null);
  const busy = useRef(false);
  const submission = useRef<Submission | null>(null);
  const places = usePlaces(form.product?.id, branchId);
  const patch = (value: Partial<MoveForm>) => { setError(''); setForm((current) => ({ ...current, ...value })); };
  const choose = (product: { id: string; name: string }) => patch({ product: { id: product.id, name: product.name }, from: '', to: null, quantity: 1 });

  // Places belong to one branch: switching it starts the places again.
  const lastBranch = useRef(branchId);
  useEffect(() => {
    if (lastBranch.current === branchId) return;
    lastBranch.current = branchId;
    patch({ from: '', to: null });
  }, [branchId]);
  useFocusEffect(
    useCallback(() => {
      const scanned = takeScanned('move');
      if (scanned) choose(scanned);
      // Only a returning scan matters; `choose` sets state and nothing else.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  const problem = moveProblem(form, places);
  const held = [
    { value: '', label: `Shop floor (${places.data?.shopFloor ?? 0})` },
    ...(places.data?.warehouses ?? []).map((place) => ({ value: place.id, label: `${place.name} (${place.quantity})` })),
  ];

  const move = async () => {
    if (busy.current || problem) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const { randomUUID } = await import('expo-crypto');
      const payload = movePayload(form);
      submission.current = nextSubmission(submission.current, { payload, branchId }, randomUUID);
      if (cloud) {
        const row = await enqueueCloudAction({ type: 'warehouse.move', submissionKey: submission.current.key,
          payload: { ...payload }, summary: moveSummary(form, places), branchId });
        setDone({ id: row.id });
      } else {
        await moveStockNow(client.client, payload, submission.current.key, branchId);
        setDone({ id: '' });
        void queryClient.invalidateQueries();
      }
    } catch (failure) {
      setError(englishMessage(failure instanceof Error ? failure.message : 'The move could not be saved.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const title = <Stack.Screen options={{ title: 'Move stock' }} />;
  if (done)
    return (
      <>
        {title}
        <View className="flex-1 bg-background">
          <ScrollView contentContainerClassName="gap-3 px-4 pt-4">
            {done.id ? <OutboxStatus id={done.id} /> : <Text accessibilityRole="alert" className="font-sans-bold text-base text-emerald-700">Moved.</Text>}
          </ScrollView>
          <DockedBar>
            <PrimaryButton label="Move another" variant="outline" onPress={() => { submission.current = null; setForm(start()); setDone(null); }} />
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        </View>
      </>
    );

  return (
    <>
      {title}
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          {form.product ? (
            <Text className="font-sans-bold text-lg" style={{ writingDirection: 'auto', textAlign: 'left' }}>{form.product.name}</Text>
          ) : null}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <PrimaryButton testID="move-scan" label="Scan" icon={ScanLine} variant="outline" size="compact"
                onPress={() => router.push({ pathname: '/scan', params: { purpose: 'move' } })} />
            </View>
            <View className="flex-1">
              <PrimaryButton testID="move-pick" label={form.product ? 'Change product' : 'Find product'} icon={Search} variant="outline" size="compact" onPress={() => setPicking(true)} />
            </View>
          </View>
          {form.product && places.status === 'loading' ? <Text className="text-xs text-muted-foreground">Reading the places…</Text> : null}
          {form.product && places.status === 'error' ? <InlineError message={PLACES_FAILED} onRetry={places.retry} /> : null}
          {form.product && places.status === 'none' ? <Text className="text-sm text-muted-foreground">This branch has no warehouse.</Text> : null}
          {form.product && places.status === 'ready' ? (
            <>
              <ChoiceChips label="From" options={held} value={form.from} onChange={(from) => patch({ from })} />
              <ChoiceChips label="To" options={held} value={form.to} onChange={(to) => patch({ to })} />
              <View className="gap-2">
                <Text className="font-sans-semibold text-sm">Quantity</Text>
                <QuantityStepper min={1} label="Quantity to move" value={form.quantity} onChange={(quantity) => patch({ quantity })} />
              </View>
              <Text className="text-sm text-muted-foreground" style={{ writingDirection: 'auto' }}>
                {form.to === null
                  ? `Branch total ${places.data!.total} stays the same.`
                  : `${placeName(places.data, form.to)} has ${places.data!.warehouses.find((place) => place.id === form.to)?.quantity ?? places.data!.shopFloor} now. Branch total ${places.data!.total} stays the same.`}
              </Text>
              {cloud ? <Text className="text-xs text-muted-foreground">Figures are from the last sync.</Text> : null}
              {problem && form.to !== null ? <Text accessibilityRole="alert" className="text-sm text-destructive">{problem}</Text> : null}
            </>
          ) : null}
          {error ? <InlineError message={error} /> : null}
          {form.product ? <PendingMoves branchId={branchId} productId={form.product.id} /> : null}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="move-confirm" label="Move stock" icon={ArrowLeftRight} loading={saving} disabled={Boolean(problem)} onPress={() => void move()} />
        </DockedBar>
      </View>
      <BottomSheet title="Products" visible={picking} onClose={() => setPicking(false)}>
        {picking ? (
          <View style={{ height: Math.round(height * 0.6) }}>
            <ProductPicker onSelect={(product) => { choose(product); setPicking(false); }} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}
