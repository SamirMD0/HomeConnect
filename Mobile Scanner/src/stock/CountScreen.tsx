import { BranchStockNote } from './BranchStockNote';
import { productCode } from '../lib/product-code';
import { useEffect, useRef, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Search, Trash2 } from 'lucide-react-native';
import { HcApiError } from '../api/hc-client';
import { getProduct } from '../api/catalog-api';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { useLookup } from '../lookup/useLookup';
import { queryKeys } from '../query/keys';
import { ProductPicker } from '../sales/ProductPicker';
import { BottomSheet, InlineError, PrimaryButton, StatusPill } from '../kit';
import type { KitTone } from '../kit/tone';
import { ScanPanel } from './ScanPanel';
import { BigChip } from './BigChip';
import { QuantityStepper } from './QuantityStepper';
import { SessionBar } from './SessionBar';
import { sessionSummary, signed } from './stock-model';
import { currentStock, postMovement, productForCode } from './stock-api';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { buildCloudMovementPayload } from './stock-logic';
import { useStockDraft, type CountStore } from './stock-drafts';
import { PlaceField } from './PlaceField';
import { countBelowWarehouses, placeGone, placeHeld, useProductPlaces, type Places, PLACE_GONE } from './places';
import { branchPlaces } from './warehouse-api';
import { useWarehouses } from '../warehouses/WarehouseParts';
import {
  addCountScan,
  countDifference,
  countPayload,
  countSummary,
  englishMessage,
  isStaleStockMessage,
  linesToSubmit,
  markLine,
  rebaseCountLine,
  removeCountLine,
  resolveStale,
  setCounted,
  type CountForm,
  type CountLine,
} from './stock-logic';

type Banner = { tone: 'info' | 'success' | 'warning' | 'danger'; message: string } | null;

const statusText: Record<CountLine['status'], string> = {
  pending: 'Not submitted',
  done: 'Saved on the PC',
  matched: 'Matches the PC',
  conflict: 'Stock changed on the PC',
  error: 'Rejected',
};

/** Stock count: scan, review differences, and post STOCK_COUNT corrections (admin only). */
export function CountScreen() {
  const { client, scope, session } = useLookup();
  const queryClient = useQueryClient();
  const draft = useStockDraft<CountStore>(scope, 'count');
  const cloud = session.mode === 'cloud';
  const [banner, setBanner] = useState<Banner>(null),
    [submitting, setSubmitting] = useState(false),
    [searching, setSearching] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [lastId, setLastId] = useState<string | null>(null);
  // Opened from a product page (?productId=): start with that product, once.
  const { productId } = useLocalSearchParams<{ productId?: string }>();
  const preselected = useRef(false);

  const store = draft.store,
    form = store?.current.form ?? null;
  const warehouses = useWarehouses();
  const active = warehouses.rows.filter((row) => row.isActive);
  const counted = form?.warehouseId ?? '';
  // The warehouses to count in, as the shared place picker reads them (names only: no one product yet).
  const choices: Places = {
    status: warehouses.isError ? 'error' : !warehouses.data ? 'loading' : active.length ? 'ready' : 'none',
    data: { branchId: scope.branchId, branchName: '', total: 0, shopFloor: 0, warehouses: active.map((row) => ({ id: row.id, name: row.name, quantity: row.used })) },
    retry: () => void warehouses.refetch(),
  };
  const countedName = warehouses.rows.find((row) => row.id === counted)?.name ?? 'the warehouse';
  const placesOf = useProductPlaces((form?.lines ?? []).map((line) => ({ productId: line.productId, branchId: scope.branchId })));
  const gone = placeGone(choices, counted);
  /** Why a line cannot be sent from where this count stands, or ''. */
  const lineProblem = (line: CountLine) => {
    if (gone) return PLACE_GONE;
    if (line.status === 'done' || line.status === 'matched') return '';
    const places = placesOf(line.productId, scope.branchId);
    if (places.status === 'loading') return 'Reading the places…';
    if (places.status === 'error') return 'Could not load the places of this branch.';
    return counted ? '' : countBelowWarehouses(places.data, line.counted);
  };
  /** What the PC holds where this count is counting. */
  const nowAt = async (id: string) => {
    if (!counted) return currentStock(client, id);
    const held = placeHeld(await branchPlaces(client, id, scope.branchId), counted);
    if (held === undefined) throw new Error(PLACE_GONE);
    return held;
  };

  const update = async (change: (current: CountForm) => CountForm) => {
    const latest = store?.current.form;
    if (!store || !latest) return;
    await store.edit(change(latest));
  };

  const addProduct = async (product: Parameters<typeof addCountScan>[1]) => {
    try {
      const warehouseId = store?.current.form?.warehouseId;
      const held = warehouseId ? placeHeld(await branchPlaces(client, product.id, scope.branchId), warehouseId) : undefined;
      await update((current) => addCountScan(current, product, held));
      setLastId(product.id);
      setBanner({ tone: 'success', message: `Counted ${product.name}.` });
      return true;
    } catch (error) {
      setBanner({ tone: 'danger', message: error instanceof Error ? error.message : 'Could not add it.' });
      return false;
    }
  };

  const onCode = async (code: string) => {
    try {
      return await addProduct(await productForCode(client, code));
    } catch (error) {
      setBanner({
        tone: 'danger',
        message: englishMessage(error instanceof Error ? error.message : 'Lookup failed.'),
      });
      return false;
    }
  };

  useEffect(() => {
    const form = store?.current.form;
    if (!productId || preselected.current || !form || session.user?.role !== 'ADMIN') return;
    preselected.current = true;
    // Already in this count: just show it (never adds a second unit).
    if (form.lines.some((line) => line.productId === productId)) {
      setLastId(productId);
      return;
    }
    void getProduct(client, productId)
      .then((product) => addProduct(product))
      .catch((error: Error) => setBanner({ tone: 'danger', message: englishMessage(error.message) }));
    // Runs once the draft is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, store]);

  if (session.user?.role !== 'ADMIN')
    return (
      <>
        <Stack.Screen options={{ title: 'Stock count' }} />
      <BranchStockNote />
        <EmptyState
          title="Administrators only"
          message="A stock count corrects this branch’s stock, which only an administrator can do on the PC. Use Receive from supplier or Adjust stock to add stock."
        />
      </>
    );

  const submit = async () => {
    if (!store || !form || linesToSubmit(form).some(lineProblem)) return;
    setSubmitting(true);
    setBanner(null);
    let saved = 0;
    if (cloud) {
      try {
        for (const line of linesToSubmit(form)) {
          const latest = store.current.form!;
          countPayload(latest, line);
          const payload = buildCloudMovementPayload({
            productId: line.productId, type: 'STOCK_COUNT', quantity: String(line.counted),
            reason: latest.reason, note: latest.note, warehouseId: latest.warehouseId,
          });
          await enqueueCloudAction({
            type: 'stock_movement.create',
            branchId: scope.branchId,
            submissionKey: (await import('expo-crypto')).randomUUID(),
            payload,
            summary: `Stock count · ${line.name} → ${line.counted}`,
          });
          await update((f) => markLine(f, line.productId, { status: 'done', message: 'Sent to the shop PC. Open Waiting for its result.' }));
          saved += 1;
        }
        setBanner({ tone: 'success', message: `${saved} correction${saved === 1 ? '' : 's'} sent to the shop PC.` });
      } catch (error) {
        setBanner({ tone: 'danger', message: error instanceof Error ? error.message : 'Could not send the count.' });
      } finally {
        setSubmitting(false);
      }
      return;
    }
    try {
      for (const line of linesToSubmit(form)) {
        const latest = store.current.form!;
        const current = latest.lines.find((row) => row.productId === line.productId);
        if (!current) continue;
        try {
          const result = await postMovement(client, line.productId, countPayload(latest, current), scope.branchId);
          await update((f) =>
            markLine(f, line.productId, { status: result.changed ? 'done' : 'matched', message: null })
          );
          saved += 1;
        } catch (error) {
          if (!(error instanceof HcApiError)) throw error;
          if (error.code === 'OLD_PC') {
            setBanner({ tone: 'danger', message: englishMessage(error.message) });
            return;
          }
          if (error.status === 400 && isStaleStockMessage(error.message)) {
            const now = await nowAt(line.productId);
            const resolved = resolveStale(current, now);
            await update((f) =>
              markLine(f, line.productId, { status: resolved.status, message: resolved.message })
            );
            if (resolved.status === 'done') saved += 1;
            continue;
          }
          if (error.status && error.status >= 400 && error.status < 500 && error.status !== 401) {
            await update((f) =>
              markLine(f, line.productId, { status: 'error', message: englishMessage(error.message) })
            );
            continue;
          }
          // Offline, timeout or server error: stop. A retry is safe because each
          // line carries the stock it was counted against.
          setBanner({
            tone: 'warning',
            message: `${englishMessage(error.message)} ${saved} line(s) were saved. Submit again to continue; nothing is applied twice.`,
          });
          return;
        }
      }
      const summary = countSummary(store.current.form!);
      setBanner(
        summary.conflicts || store.current.form!.lines.some((l) => l.status === 'error')
          ? { tone: 'warning', message: 'Some lines need attention. Review them below.' }
          : { tone: 'success', message: 'Count saved on the PC.' }
      );
    } catch (error) {
      setBanner({ tone: 'danger', message: error instanceof Error ? error.message : 'Submit failed.' });
    } finally {
      setSubmitting(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    }
  };

  if (!form)
    return (
      <>
        <Stack.Screen options={{ title: 'Stock count' }} />
      <BranchStockNote />
        {draft.error ? <InlineError message={draft.error} /> : null}
      </>
    );

  const summary = countSummary(form),
    toSend = linesToSubmit(form).length,
    finished = summary.total > 0 && toSend === 0 && summary.conflicts === 0;
  const tally = sessionSummary(form.lines, (line) => line.counted);
  const current = form.lines.find((line) => line.productId === lastId) ?? form.lines[0];

  if (searching)
    return (
      <>
        <Stack.Screen options={{ title: 'Add to count' }} />
        <View className="px-4 pt-3">
          <PrimaryButton label="Back to count" variant="outline" onPress={() => setSearching(false)} />
        </View>
        <ProductPicker
          onSelect={(product) => {
            setSearching(false);
            void addProduct(product);
          }}
        />
      </>
    );

  return (
    <>
      <Stack.Screen options={{ title: 'Stock count' }} />
      <BranchStockNote />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {banner ? <BannerLine banner={banner} /> : null}
          {form.lines.length ? (
            counted ? <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>{`Counting in ${countedName}`}</Text>
              : choices.status === 'ready' ? <Text className="font-sans-semibold text-sm">Counting the whole branch</Text> : null
          ) : (
            <PlaceField places={choices} value={counted} hideCounts label="Count" floorLabel="Whole branch"
              onChange={(warehouseId) => void update((f) => (f.lines.length ? f : { ...f, warehouseId }))} />
          )}
          {gone ? <InlineError message={`${PLACE_GONE}. Discard this count and start again.`} /> : null}
          {finished ? (
            <View className="gap-3">
              <View className="items-center gap-1 rounded-3xl border border-emerald-200 bg-emerald-50 px-4 py-6">
                <Text className="font-sans-bold text-base text-emerald-700">Count saved</Text>
                <Text className="text-sm text-emerald-700">{`${summary.submitted} of ${summary.total} sent`}</Text>
              </View>
              <PrimaryButton label="Start a new count" onPress={() => void draft.restart()} />
            </View>
          ) : (
            <>
              <View className="flex-row">
                <BigChip label="Search products" icon={Search} onPress={() => setSearching(true)} />
              </View>
              <ScanPanel compact onCode={onCode} disabled={submitting} hint="Each scan adds one" />
              {current ? (
                <CountCard
                  line={current}
                  locked={submitting || current.status === 'done' || current.status === 'matched'}
                  place={counted ? countedName : ''}
                  problem={lineProblem(current)}
                  onCount={(value) =>
                    void update((f) => setCounted(f, current.productId, value)).catch((e: Error) => setBanner({ tone: 'danger', message: e.message }))
                  }
                />
              ) : (
                <Text className="py-6 text-center text-sm text-muted-foreground">Search or type a code to add the first product</Text>
              )}
            </>
          )}
        </ScrollView>
        {!finished ? <SessionBar testID="count-review" items={tally.items} units={tally.units} onReview={() => setReviewing(true)} disabled={submitting} /> : null}
      </View>

      <BottomSheet
        visible={reviewing}
        onClose={() => setReviewing(false)}
        title={`Review count · ${summary.total}`}
        footer={
          <>
            {summary.total > 0 && summary.submitted === 0 ? (
              <PrimaryButton
                label="Discard"
                variant="outline"
                disabled={submitting}
                onPress={() => {
                  setReviewing(false);
                  void draft.restart();
                }}
              />
            ) : null}
            <PrimaryButton
              testID="count-submit"
              label={toSend ? `Submit ${toSend}` : 'Nothing to send'}
              loading={submitting}
              disabled={!toSend || !form.reason.trim() || linesToSubmit(form).some((line) => Boolean(lineProblem(line)))}
              onPress={() => void submit()}
            />
          </>
        }
      >
        <View className="gap-3">
          <Text className="text-[13px] text-muted-foreground">{`${summary.changed} to correct · ${summary.matching} match · ${summary.submitted} sent`}</Text>
          <View className="overflow-hidden rounded-2xl border border-border">
            {form.lines.map((line, index) => (
              <ReviewRow
                key={line.productId}
                first={index === 0}
                line={line}
                problem={lineProblem(line)}
                locked={submitting || line.status === 'done' || line.status === 'matched'}
                onCount={(value) =>
                  void update((f) => setCounted(f, line.productId, value)).catch((e: Error) => setBanner({ tone: 'danger', message: e.message }))
                }
                onRemove={() => void update((f) => removeCountLine(f, line.productId))}
                onRebase={async () => {
                  const now = await nowAt(line.productId);
                  await update((f) => rebaseCountLine(f, line.productId, now));
                }}
              />
            ))}
          </View>
          <AppInput label="Reason" value={form.reason} maxLength={1000} onChangeText={(reason) => void update((f) => ({ ...f, reason }))} />
          <AppInput label="Note (optional)" value={form.note} maxLength={2000} onChangeText={(note) => void update((f) => ({ ...f, note }))} />
        </View>
      </BottomSheet>
    </>
  );
}

function BannerLine({ banner }: { banner: NonNullable<Banner> }) {
  if (banner.tone === 'danger' || banner.tone === 'warning') return <InlineError message={banner.message} />;
  return (
    <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <Text className="text-sm text-emerald-700">{banner.message}</Text>
    </View>
  );
}

const statusTone: Record<CountLine['status'], KitTone> = {
  pending: 'neutral',
  done: 'success',
  matched: 'success',
  conflict: 'danger',
  error: 'danger',
};

/** The product just scanned: PC stock, the big counted stepper, the difference. */
function CountCard({ line, locked, place, problem, onCount }: { line: CountLine; locked: boolean; place: string; problem: string; onCount: (value: number) => void }) {
  const difference = countDifference(line);
  return (
    <View testID="count-current" className="gap-3 rounded-3xl border border-border bg-card p-4">
      <View className="gap-0.5">
        <Text numberOfLines={2} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {line.name}
        </Text>
        <Text className="text-[13px] text-muted-foreground">{productCode(line)}</Text>
      </View>
      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>{place ? `In ${place} ${line.expected}` : `PC stock ${line.expected}`}</Text>
        <StatusPill label={difference === 0 ? 'Matches' : signed(difference)} tone={difference === 0 ? 'success' : 'warning'} />
      </View>
      {locked ? (
        <StatusPill label={statusText[line.status]} tone={statusTone[line.status]} />
      ) : (
        <View className="items-center">
          <QuantityStepper value={line.counted} min={0} label={`Counted quantity for ${line.name}`} onChange={onCount} />
        </View>
      )}
      {problem ? <Text accessibilityRole="alert" className="text-sm text-destructive">{problem}</Text> : null}
    </View>
  );
}

/** One line in the review sheet: PC → counted, difference, status, edit or remove. */
function ReviewRow({
  line,
  problem,
  locked,
  first,
  onCount,
  onRemove,
  onRebase,
}: {
  line: CountLine;
  problem: string;
  locked: boolean;
  first: boolean;
  onCount: (value: number) => void;
  onRemove: () => void;
  onRebase: () => Promise<void>;
}) {
  const colors = useColors();
  const difference = countDifference(line);
  return (
    <View className={cn('gap-2 bg-card px-3 py-3', !first && 'border-t border-border')}>
      <View className="flex-row items-start gap-2">
        <View className="min-w-0 flex-1">
          <Text numberOfLines={2} className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
            {line.name}
          </Text>
          <Text className="text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>{`PC ${line.expected} → ${line.counted}`}</Text>
        </View>
        <StatusPill label={difference === 0 ? '0' : signed(difference)} tone={difference === 0 ? 'success' : 'warning'} />
      </View>
      {line.status !== 'pending' ? <StatusPill label={statusText[line.status]} tone={statusTone[line.status]} /> : null}
      {line.message ? <Text className="text-xs text-red-700">{line.message}</Text> : null}
      {problem ? <Text className="text-xs text-red-700">{problem}</Text> : null}
      {!locked ? (
        <View className="flex-row items-center justify-between">
          <QuantityStepper size="compact" value={line.counted} min={0} label={`Counted quantity for ${line.name}`} onChange={onCount} />
          {line.status !== 'conflict' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${line.name}`} onPress={onRemove} className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
              <Trash2 size={18} color={colors['red-600']} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {line.status === 'conflict' ? <PrimaryButton label="Use PC stock as start" variant="outline" onPress={() => void onRebase()} /> : null}
    </View>
  );
}
