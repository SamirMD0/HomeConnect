import { useEffect, useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ChevronRight, Search, Trash2 } from 'lucide-react-native';
import { listSuppliers } from '../api/suppliers-api';
import { HcApiError } from '../api/hc-client';
import { getProduct } from '../api/catalog-api';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { useLookup } from '../lookup/useLookup';
import { localDate } from '../lookup/filters';
import { queryKeys } from '../query/keys';
import { ProductPicker } from '../sales/ProductPicker';
import { BottomSheet, InlineError, PrimaryButton } from '../kit';
import { ScanPanel } from './ScanPanel';
import { BigChip } from './BigChip';
import { QuantityStepper } from './QuantityStepper';
import { SessionBar } from './SessionBar';
import { DateField } from '../kit/DateField';
import { sessionSummary } from './stock-model';
import { createReceiving, productForCode, receivingDuplicateCheck } from './stock-api';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useStockDraft, type ReceiveStore } from './stock-drafts';
import { PlaceField } from './PlaceField';
import { placeBlocked, useProductPlaces } from './places';
import {
  addReceiveScan,
  buildReceivingPayload,
  englishMessage,
  removeReceiveLine,
  setReceiveQuantity,
  type ReceiveForm,
} from './stock-logic';

/** A cloud receiving is queued for the PC; its stored result names the action. */
const queuedId = (result: unknown) =>
  result && typeof (result as { queuedActionId?: unknown }).queuedActionId === 'string'
    ? (result as { queuedActionId: string }).queuedActionId
    : null;

type Banner = { tone: 'success' | 'warning' | 'danger'; message: string } | null;

const PAGE = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;

/**
 * Receive from supplier into shared stock, as the desktop New receiving page does:
 * scan products (each scan adds one), set quantities, then review supplier,
 * reference and date before saving. The form and its idempotency key are
 * saved on the phone, so a retry after a lost response returns the same
 * receiving instead of adding the stock twice.
 */
export function ReceiveScreen() {
  const { client, key, scope, session } = useLookup();
  const colors = useColors();
  const cloud = session.mode === 'cloud';
  const queryClient = useQueryClient();
  const draft = useStockDraft<ReceiveStore>(scope, 'receive');
  const [banner, setBanner] = useState<Banner>(null),
    [mode, setMode] = useState<'form' | 'products' | 'suppliers'>('form'),
    [supplierSearch, setSupplierSearch] = useState(''),
    [submitting, setSubmitting] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [lastId, setLastId] = useState<string | null>(null);
  // Opened from a product page (?productId=): start with that product, once.
  const { productId } = useLocalSearchParams<{ productId?: string }>();
  const preselected = useRef(false);
  const store = draft.store,
    record = store?.current,
    form = record?.form ?? null;

  const suppliers = useQuery({
    queryKey: key('receive-suppliers'),
    queryFn: () => listSuppliers(client),
    enabled: mode === 'suppliers',
  });
  const placesOf = useProductPlaces((form?.lines ?? []).map((line) => ({ productId: line.productId, branchId: scope.branchId })));
  const placeUnknown = (form?.lines ?? []).some((line) => placeBlocked(placesOf(line.productId, scope.branchId), line.warehouseId));
  const setPlace = (productId: string, warehouseId: string) =>
    void update((f) => ({ ...f, lines: f.lines.map((line) => (line.productId === productId ? { ...line, warehouseId: warehouseId || undefined } : line)) }));
  const reference = form?.referenceNumber.trim() ?? '';
  const duplicate = useQuery({
    queryKey: key('receiving-duplicate', { supplierId: form?.supplierId, reference }),
    queryFn: () => receivingDuplicateCheck(client, form!.supplierId, reference),
    // Over the cloud the PC checks the reference itself when it applies the receiving.
    enabled: Boolean(form?.supplierId && reference) && !cloud,
  });

  const update = async (change: (current: ReceiveForm) => ReceiveForm) => {
    const latest = store?.current.form;
    if (!store || !latest) return false;
    try {
      await store.edit(change(latest));
      return true;
    } catch (error) {
      setBanner({ tone: 'danger', message: error instanceof Error ? error.message : 'Could not update.' });
      return false;
    }
  };

  const addProduct = async (product: Parameters<typeof addReceiveScan>[1]) => {
    const ok = await update((current) => addReceiveScan(current, product));
    if (ok) {
      setLastId(product.id);
      setBanner({ tone: 'success', message: `Added ${product.name}.` });
    }
    return ok;
  };

  const onCode = async (code: string) => {
    try {
      return await addProduct(await productForCode(client, code));
    } catch (error) {
      setBanner({ tone: 'danger', message: englishMessage(error instanceof Error ? error.message : 'Lookup failed.') });
      return false;
    }
  };

  useEffect(() => {
    const latest = store?.current;
    if (!productId || preselected.current || !latest || latest.phase !== 'editing') return;
    preselected.current = true;
    // Already on this receiving: just show it (never adds a second unit).
    if (latest.form?.lines.some((line) => line.productId === productId)) {
      setLastId(productId);
      return;
    }
    void getProduct(client, productId)
      .then((product) => addProduct(product))
      .catch((error: Error) => setBanner({ tone: 'danger', message: englishMessage(error.message) }));
    // Runs once the draft is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, store]);

  const submit = async () => {
    // A retry of a saved receiving sends the same payload, places and all.
    if (!store || (store.current.phase === 'editing' && placeUnknown)) return;
    setSubmitting(true);
    setBanner(null);
    try {
      await store.submit(
        (current, idempotencyKey) => buildReceivingPayload(current, idempotencyKey, localDate()),
        async (payload) => {
          if (!cloud) return createReceiving(client, payload);
          // The saved idempotency key doubles as the action's submission key.
          const action = await enqueueCloudAction({
            branchId: scope.branchId,
            type: 'stock_receiving.create',
            submissionKey: payload.idempotencyKey,
            payload: { ...payload },
            summary: `Receiving · ${payload.items.length} product${payload.items.length === 1 ? '' : 's'}${payload.referenceNumber ? ` · Ref ${payload.referenceNumber}` : ''}`,
          });
          return { queuedActionId: action.id } as unknown as Awaited<ReturnType<typeof createReceiving>>;
        }
      );
      setReviewing(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    } catch (error) {
      const message = englishMessage(error instanceof Error ? error.message : 'Could not save.');
      setBanner({ tone: 'danger', message });
      setReviewing(false);
      // A validation answer is a definite "not saved": unlock the form to fix it.
      if (error instanceof HcApiError && [400, 404, 422].includes(error.status ?? 0))
        await store.editRejected().catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  };

  if (!store || !record)
    return (
      <>
        <Stack.Screen options={{ title: 'Receive from supplier' }} />
        {draft.error ? <InlineError message={draft.error} /> : null}
      </>
    );

  if (record.phase === 'saved' && record.result)
    return (
      <>
        <Stack.Screen options={{ title: 'Receive from supplier' }} />
        <ScrollView contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
          {queuedId(record.result) ? (
            <OutboxStatus id={queuedId(record.result)!} />
          ) : (
            <View className="items-center gap-1 rounded-3xl border border-emerald-200 bg-emerald-50 px-4 py-6">
              <Text className="font-sans-bold text-base text-emerald-700">Goods received</Text>
              <Text className="text-center text-sm text-emerald-700">
                {`Saved on the PC${record.result.referenceNumber ? ` · Ref ${record.result.referenceNumber}` : ''}`}
              </Text>
            </View>
          )}
          <PrimaryButton label="Receive more goods" onPress={() => void draft.restart()} />
        </ScrollView>
      </>
    );

  if (mode === 'products')
    return (
      <>
        <Stack.Screen options={{ title: 'Add products' }} />
        <View className="px-4 pt-3">
          <PrimaryButton label="Back to receiving" variant="outline" onPress={() => setMode('form')} />
        </View>
        <ProductPicker
          onSelect={(product) => {
            setMode('form');
            void addProduct(product).catch(() => undefined);
          }}
        />
      </>
    );

  if (mode === 'suppliers') {
    const term = supplierSearch.trim().toLocaleLowerCase();
    const rows = (suppliers.data ?? []).filter((s) => !term || s.name.toLocaleLowerCase().includes(term));
    const pick = (supplierId: string, supplierName: string) => {
      void update((f) => ({ ...f, supplierId, supplierName }));
      setMode('form');
      setReviewing(true);
    };
    return (
      <>
        <Stack.Screen options={{ title: 'Choose supplier' }} />
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
          <View className="h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              value={supplierSearch}
              onChangeText={setSupplierSearch}
              placeholder="Search suppliers"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
          {suppliers.isError ? <InlineError message="Could not load suppliers." /> : null}
          <View className="overflow-hidden rounded-2xl border border-border bg-card">
            <SupplierRow first name="No supplier" onPress={() => pick('', '')} />
            {rows.slice(0, 50).map((supplier) => (
              <SupplierRow key={supplier.id} name={supplier.name} phone={supplier.phone ?? undefined} onPress={() => pick(supplier.id, supplier.name)} />
            ))}
          </View>
        </ScrollView>
      </>
    );
  }

  const locked = record.phase === 'submitted';
  const current = form!;
  const tally = sessionSummary(current.lines, (line) => line.quantity);
  const last = current.lines.find((line) => line.productId === lastId) ?? current.lines[current.lines.length - 1];

  return (
    <>
      <Stack.Screen options={{ title: 'Receive from supplier' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
          {banner ? <BannerLine banner={banner} /> : null}
          {locked ? (
            <View className="gap-3">
              <InlineError message="Not confirmed yet. Retry to finish." />
              <PrimaryButton label="Retry saving" loading={submitting} onPress={() => void submit()} />
            </View>
          ) : (
            <>
              <View className="flex-row">
                <BigChip label="Search products" icon={Search} onPress={() => setMode('products')} />
              </View>
              <ScanPanel compact onCode={onCode} disabled={submitting} hint="Each scan adds one" />
              {last ? (
                <View testID="receive-current" className="gap-3 rounded-3xl border border-border bg-card p-4">
                  <View className="gap-0.5">
                    <Text numberOfLines={2} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                      {last.name}
                    </Text>
                    <Text className="text-[13px] text-muted-foreground">{productCode(last)}</Text>
                  </View>
                  <View className="items-center">
                    <QuantityStepper
                      value={last.quantity}
                      min={1}
                      label={`Quantity received for ${last.name}`}
                      onChange={(quantity) => void update((f) => setReceiveQuantity(f, last.productId, quantity))}
                    />
                  </View>
                  <PlaceField places={placesOf(last.productId, scope.branchId)} value={last.warehouseId ?? ''} label="Put in"
                    onChange={(warehouseId) => setPlace(last.productId, warehouseId)} />
                </View>
              ) : (
                <Text className="py-6 text-center text-sm text-muted-foreground">Search or type a code to add the first product</Text>
              )}
            </>
          )}
        </ScrollView>
        {!locked ? <SessionBar testID="receive-review" items={tally.items} units={tally.units} onReview={() => setReviewing(true)} disabled={submitting} /> : null}
      </View>

      <BottomSheet
        visible={reviewing && !locked}
        onClose={() => setReviewing(false)}
        title="Review receiving"
        footer={
          <>
            <PrimaryButton
              label="Discard"
              variant="outline"
              disabled={submitting}
              onPress={() => {
                setReviewing(false);
                void draft.restart();
              }}
            />
            <PrimaryButton
              testID="receive-submit"
              label="Save"
              loading={submitting}
              disabled={!current.lines.length || placeUnknown}
              onPress={() => void submit()}
            />
          </>
        }
      >
        <View className="gap-3">
          <View className="overflow-hidden rounded-2xl border border-border">
            {current.lines.map((line, index) => (
              <View key={line.productId} className={cn('gap-2 bg-card px-3 py-3', index > 0 && 'border-t border-border')}>
                <View className="flex-row items-start gap-2">
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={2} className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                      {line.name}
                    </Text>
                    <Text className="text-xs text-muted-foreground">{productCode(line)}</Text>
                  </View>
                </View>
                <View className="flex-row items-center justify-between">
                  <QuantityStepper
                    size="compact"
                    value={line.quantity}
                    min={1}
                    label={`Quantity received for ${line.name}`}
                    onChange={(quantity) => void update((f) => setReceiveQuantity(f, line.productId, quantity))}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${line.name}`}
                    onPress={() => void update((f) => removeReceiveLine(f, line.productId))}
                    className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
                  >
                    <Trash2 size={18} color={colors['red-600']} />
                  </Pressable>
                </View>
                <PlaceField places={placesOf(line.productId, scope.branchId)} value={line.warehouseId ?? ''} label="Put in"
                  onChange={(warehouseId) => setPlace(line.productId, warehouseId)} />
              </View>
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setReviewing(false);
              setMode('suppliers');
            }}
            className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 active:bg-muted"
          >
            <Building2 size={20} color={colors['slate-500']} />
            <View className="min-w-0 flex-1">
              <Text className="text-xs text-muted-foreground">Supplier</Text>
              <Text numberOfLines={1} className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {current.supplierName || 'No supplier'}
              </Text>
            </View>
            <ChevronRight size={18} color={colors['slate-400']} />
          </Pressable>
          <AppInput
            label="Reference number (optional)"
            value={current.referenceNumber}
            maxLength={200}
            onChangeText={(referenceNumber) => void update((f) => ({ ...f, referenceNumber }))}
          />
          {duplicate.data?.duplicate ? (
            <View className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2">
              <Text className="text-sm text-amber-800">
                A receiving with this supplier and reference may already exist. You can still save after checking it on the PC.
              </Text>
            </View>
          ) : null}
          <View className="flex-row">
            <DateField testID="receive-date" label="Received" value={current.receivedOn} onChange={(receivedOn) => void update((f) => ({ ...f, receivedOn }))} />
          </View>
          <AppInput label="Note (optional)" value={current.note} maxLength={2000} onChangeText={(note) => void update((f) => ({ ...f, note }))} />
        </View>
      </BottomSheet>
    </>
  );
}

function SupplierRow({ name, phone, first, onPress }: { name: string; phone?: string; first?: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={cn('min-h-14 flex-row items-center gap-3 px-3 py-2 active:bg-muted', !first && 'border-t border-border')}
    >
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {name}
        </Text>
        {phone ? <Text className="text-xs text-muted-foreground">{phone}</Text> : null}
      </View>
      <ChevronRight size={18} color={colors['slate-400']} />
    </Pressable>
  );
}

function BannerLine({ banner }: { banner: NonNullable<Banner> }) {
  if (banner.tone !== 'success') return <InlineError message={banner.message} />;
  return (
    <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <Text className="text-sm text-emerald-700">{banner.message}</Text>
    </View>
  );
}
