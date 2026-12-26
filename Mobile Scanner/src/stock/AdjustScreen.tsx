import { BranchStockNote } from './BranchStockNote';
import { productCode } from '../lib/product-code';
import { hasBranchStockSnapshot } from '@shared/branch-stock-projection';
import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ClipboardCheck } from 'lucide-react-native';
import { getInventory, getProduct } from '../api/catalog-api';
import { HcApiError } from '../api/hc-client';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { ProductImage } from '../components/ui/product-image';
import { useColors } from '../theme/ThemeProvider';
import { useLookup } from '../lookup/useLookup';
import { ReadState } from '../lookup/ReadUI';
import { queryKeys } from '../query/keys';
import { BottomSheet, DockedBar, InfoRows, InlineError, PrimaryButton, StatusPill } from '../kit';
import { postMovement } from './stock-api';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BigChip } from './BigChip';
import { PlaceField } from './PlaceField';
import { movementPlace, placeName, usePlaces } from './places';
import { QuantityStepper } from './QuantityStepper';
import { signed } from './stock-model';
import {
  buildCloudMovementPayload,
  buildMovementPayload,
  englishMessage,
  isStaleStockMessage,
  movementAfter,
  movementLabels,
  movementTypesFor,
  type MovementType,
} from './stock-logic';

type Banner = { tone: 'success' | 'warning' | 'danger'; message: string } | null;

/** Quick reasons per change; a tap fills the Reason field, which stays editable. */
const QUICK_REASONS: Record<MovementType, string[]> = {
  MANUAL_ADD: ['Found in store', 'Opening stock', 'Correction'],
  RETURN_TO_STOCK: ['Customer return', 'Display back', 'Correction'],
  MANUAL_REMOVE: ['Used in shop', 'Shelf correction', 'Correction'],
  STOCK_COUNT: ['Shelf count', 'Recount'],
  DAMAGE_LOSS: ['Damaged', 'Lost', 'Expired'],
} as Record<MovementType, string[]>;

/** One stock movement for one product, as on the desktop StockMovementDialog. */
export function AdjustScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    router = useRouter(),
    colors = useColors();
  const { client, key, scope, session } = useLookup();
  const queryClient = useQueryClient();
  const product = useQuery({
    queryKey: queryKeys.product(scope, id),
    queryFn: () => getProduct(client, id),
    enabled: Boolean(id),
  });
  const inventory = useQuery({
    queryKey: key('product-inventory', { id }),
    queryFn: () => getInventory(client, id),
    enabled: Boolean(id),
  });
  const types = movementTypesFor(session.user?.role);
  const [type, setType] = useState<MovementType>('MANUAL_ADD'),
    [quantity, setQuantity] = useState(''),
    [reason, setReason] = useState(''),
    [note, setNote] = useState(''),
    [saving, setSaving] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [banner, setBanner] = useState<Banner>(null),
    [queued, setQueued] = useState<string | null>(null);
  const cloud = session.mode === 'cloud';

  const total = inventory.data?.product.stockQuantity;
  const places = usePlaces(inventory.data?.product.trackStock === false ? null : id, scope.branchId);
  // The place belongs to the branch it was chosen in.
  const [chosen, setChosen] = useState({ branchId: scope.branchId, warehouseId: '' });
  const place = chosen.branchId === scope.branchId ? chosen.warehouseId : '';
  const at = movementPlace(places, place, type, total);
  const before = at.now;
  const parsed = /^\d+$/.test(quantity.trim()) ? Number(quantity) : null;
  // The PC payload only carries the expected stock and the quantity, so the
  // "after" figure is the phone's existing preview (movementAfter), as before.
  const after = before !== undefined && parsed !== null ? movementAfter(type, before, parsed) : null;
  const difference = before !== undefined && after !== null ? after - before : null;
  const placeProblem = at.problem(parsed ?? 0);
  const stockReady = hasBranchStockSnapshot(product.data);
  const ready = stockReady && !placeProblem && !((!cloud && (before === undefined || at.expectedBefore === undefined)) || !quantity || !reason.trim());

  const save = async () => {
    if (placeProblem || (!cloud && (before === undefined || at.expectedBefore === undefined))) return;
    setSaving(true);
    setBanner(null);
    if (cloud) {
      try {
        const payload = buildCloudMovementPayload({ productId: id, type, quantity, reason, note, warehouseId: place });
        const action = await enqueueCloudAction({
          type: 'stock_movement.create',
          branchId: scope.branchId,
          submissionKey: (await import('expo-crypto')).randomUUID(),
          payload,
          summary: `Stock · ${movementLabels[type]} ${payload.quantity} · ${product.data?.name ?? 'Product'}`,
        });
        setQueued(action.id);
        setQuantity('');
      } catch (error) {
        setBanner({ tone: 'danger', message: error instanceof Error ? error.message : 'Could not save.' });
      } finally {
        setSaving(false);
        setReviewing(false);
      }
      return;
    }
    try {
      const payload = buildMovementPayload({ type, quantity, available: before!, expectedBefore: at.expectedBefore!, reason, note, warehouseId: place });
      const result = await postMovement(client, id, payload, scope.branchId);
      setQuantity('');
      setBanner({
        tone: 'success',
        message: result.changed
          ? `Saved. Branch stock is now ${result.product.stockQuantity}.`
          : englishMessage(result.message ?? 'The count already matches. Nothing changed.'),
      });
    } catch (error) {
      const message = englishMessage(error instanceof Error ? error.message : 'Could not save.');
      if (error instanceof HcApiError && isStaleStockMessage(error.message)) {
        // Also covers a retry after a lost response: nothing is applied twice.
        setBanner({
          tone: 'warning',
          message: `${message} The stock shown has been refreshed. Check the movements below before saving again.`,
        });
      } else setBanner({ tone: 'danger', message });
    } finally {
      setSaving(false);
      setReviewing(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    }
  };

  const tracked = inventory.data?.product.trackStock;
  const name = product.data?.name ?? 'Adjust stock';
  return (
    <>
      <Stack.Screen options={{ title: 'Adjust stock' }} />
      <BranchStockNote legacy={!!product.data && !stockReady} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          <ReadState query={product} />
          <ReadState query={inventory} />
          {product.data ? (
            <View className="flex-row items-center gap-3">
              <ProductImage product={product.data} size={56} />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={2} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                  {name}
                </Text>
                <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
                  {productCode(product.data)}
                </Text>
              </View>
            </View>
          ) : null}

          {tracked === false ? null : (
            <PlaceField places={places} value={place} onChange={(warehouseId) => setChosen({ branchId: scope.branchId, warehouseId })}
              {...(type === 'STOCK_COUNT' ? { label: 'Count', floorLabel: 'Whole branch', floorHeld: total } : {})} />
          )}
          {placeProblem && places.status === 'ready' && parsed !== null ? <Text accessibilityRole="alert" className="text-sm text-destructive">{placeProblem}</Text> : null}
          {before !== undefined ? (
            <View testID="adjust-preview" className="gap-2 rounded-3xl border border-border bg-card p-4">
              <View className="flex-row items-center justify-between gap-3">
                <View className="items-center">
                  <Text className="text-xs text-muted-foreground">{cloud ? 'At last sync' : 'Now'}</Text>
                  <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
                    {before}
                  </Text>
                </View>
                <ArrowRight size={22} color={colors['slate-400']} />
                <View className="items-center">
                  <Text className="text-xs text-muted-foreground">After</Text>
                  <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
                    {after ?? '—'}
                  </Text>
                </View>
                <StatusPill
                  label={difference === null ? '±0' : signed(difference)}
                  tone={difference === null || difference === 0 ? 'neutral' : difference > 0 ? 'success' : 'danger'}
                  className="px-2.5 py-1"
                />
              </View>
              <Text className="text-xs text-muted-foreground">
                {places.status === 'ready' && (place || type !== 'STOCK_COUNT') ? `Stock in ${placeName(places.data, place)}` : 'Shared stock · all branches'}
              </Text>
            </View>
          ) : null}

          {banner ? (
            banner.tone === 'success' ? (
              <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <Text className="text-sm text-emerald-700">{banner.message}</Text>
              </View>
            ) : (
              <InlineError message={banner.message} />
            )
          ) : null}
          {queued ? <OutboxStatus id={queued} /> : null}

          {tracked === false ? (
            <InlineError message="This product does not track stock." />
          ) : (
            <>
              <View className="gap-2">
                <Text className="font-sans-semibold text-sm text-muted-foreground">Change</Text>
                <View className="flex-row flex-wrap gap-2">
                  {types.map((option) => (
                    <BigChip
                      key={option}
                      testID={`adjust-type-${option}`}
                      label={movementLabels[option]}
                      selected={type === option}
                      onPress={() => {
                        setType(option);
                        setReason('');
                      }}
                    />
                  ))}
                </View>
              </View>
              <View className="items-center gap-2">
                <Text className="font-sans-semibold text-sm text-muted-foreground">{type === 'STOCK_COUNT' ? 'Counted total' : 'Quantity'}</Text>
                <QuantityStepper
                  value={parsed ?? 0}
                  min={0}
                  label={type === 'STOCK_COUNT' ? 'Counted total' : 'Quantity'}
                  onChange={(value) => setQuantity(String(value))}
                />
              </View>
              <View className="gap-2">
                <Text className="font-sans-semibold text-sm text-muted-foreground">Reason</Text>
                <View className="flex-row flex-wrap gap-2">
                  {(QUICK_REASONS[type] ?? []).map((option) => (
                    <BigChip key={option} label={option} selected={reason === option} onPress={() => setReason(option)} />
                  ))}
                </View>
                <AppInput label="Reason" value={reason} onChangeText={setReason} maxLength={1000} />
              </View>
              <AppInput label="Note (optional)" value={note} onChangeText={setNote} maxLength={2000} />
            </>
          )}
          <PrimaryButton label="Done" variant="outline" onPress={() => router.back()} />
        </ScrollView>
        {tracked !== false ? (
          <DockedBar>
            <View className="flex-1">
              <PrimaryButton testID="adjust-review" label={queued ? 'Review another' : 'Review change'} icon={ClipboardCheck} disabled={!ready} onPress={() => setReviewing(true)} />
            </View>
          </DockedBar>
        ) : null}
      </View>

      <BottomSheet
        visible={reviewing}
        onClose={() => setReviewing(false)}
        title="Confirm change"
        footer={
          <>
            <PrimaryButton label="Back" variant="outline" disabled={saving} onPress={() => setReviewing(false)} />
            <PrimaryButton testID="adjust-confirm" label="Confirm" loading={saving} disabled={!ready} onPress={() => void save()} />
          </>
        }
      >
        <InfoRows
          rows={[
            ['Product', name],
            ['Change', movementLabels[type]],
            ['Place', places.status === 'ready' ? (type === 'STOCK_COUNT' && !place ? 'Whole branch' : placeName(places.data, place)) : null],
            [type === 'STOCK_COUNT' ? 'Counted total' : 'Quantity', quantity || '—'],
            ['Stock', before !== undefined ? `${before} → ${after ?? '—'}${difference !== null ? ` (${signed(difference)})` : ''}` : null],
            ['Reason', reason || '—'],
            ['Note', note.trim() || null],
          ]}
        />
      </BottomSheet>
    </>
  );
}
