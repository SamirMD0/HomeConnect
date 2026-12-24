import { useEffect, useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { ClipboardCheck, FileClock, Receipt, RotateCcw, Trash2, X } from 'lucide-react-native';
import type { ProductRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import { AppButton } from '../components/AppButton';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { DateField } from '../kit/DateField';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { CustomersScreen } from '../lookup/screens/CustomersScreen';
import { getProduct } from '../api/catalog-api';
import { getCustomer } from '../api/customers-api';
import { createCustomer, createOrder } from '../api/sales-write-api';
import { queryKeys } from '../query/keys';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cloudMode } from '../offline/cloud-mode';
import { ProductPicker } from './ProductPicker';
import { useSalesDraft } from './useSalesDraft';
import { buildCustomerPayload, buildOrderPayload } from './payloads';
import type { OrderForm, OrderPayload } from './contracts';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import {
  Avatar,
  BottomSheet,
  ChoiceChip,
  DockedBar,
  EntityRowSkeleton,
  FormBlock,
  HeaderIcon,
  HeroChips,
  InfoRows,
  InlineError,
  MoneyHero,
  PrimaryButton,
  displayDate,
} from '../kit';
import { channelLabels, deliveryTaxLabels, prefillAction, reviewLine } from './new-order-model';
import { orderLeft } from './order-model';

/**
 * New sales order: one block per question (customer, items, sale, payment,
 * delivery), then a review sheet and a docked confirm. Opened from a
 * customer profile (`?customerId=`) it starts with that customer. The draft,
 * scan replay guard, idempotency key and PC calculation are unchanged: the
 * phone never totals the order; the PC does.
 */
export function OrderScreen() {
  const draft = useSalesDraft<OrderForm, OrderPayload>('order'),
    router = useRouter(),
    colors = useColors(),
    queryClient = useQueryClient();
  const { productId, scanKey, customerId: wantedCustomer } = useLocalSearchParams<{ productId?: string; scanKey?: string; customerId?: string }>();
  const [picker, setPicker] = useState<'customer' | 'product' | 'create' | null>(null),
    [creating, setCreating] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [reviewError, setReviewError] = useState(''),
    [reviewed, setReviewed] = useState<OrderPayload | null>(null);
  const [adding, setAdding] = useState(false),
    scanInFlight = useRef('');
  const { height } = useWindowDimensions();
  const form = draft.record?.form,
    locked = draft.record?.phase === 'submitted' || draft.mutation.isPending;
  const change = <K extends keyof OrderForm>(key: K, value: OrderForm[K]) => {
    if (form) draft.edit({ ...form, [key]: value });
  };
  const addProduct = async (product: ProductRead, eventKey?: string) => {
    const current = draft.store?.current.form;
    if (!current || draft.store?.current.phase !== 'editing') throw new Error('Resolve the current order before adding products.');
    if (!product.isActive) throw new Error('Archived products cannot be ordered.');
    const currency = product.priceCurrency ?? 'USD';
    if (current.items.length && current.currency !== currency)
      throw new Error('Choose a product in the order currency. Prices are not converted on the phone.');
    if (current.items.length >= 50) throw new Error('An order can contain at most 50 lines.');
    const line = {
      productId: product.id,
      name: product.name,
      sku: product.sku,
      model: product.model ?? null,
      quantity: '1',
      unitPrice: product.pricing?.pricingAvailable ? (product.pricing.cashPrice ?? '0.00') : (product.netPrice ?? product.price ?? '0.00'),
      discountAmount: '0.00',
    };
    await draft.store.edit({ ...current, currency, items: [...current.items, line], lastScanKey: eventKey ?? current.lastScanKey });
    setPicker(null);
  };
  useEffect(() => {
    if (!productId || !scanKey || !draft.store || draft.record?.phase !== 'editing' || draft.record.form?.lastScanKey === scanKey || scanInFlight.current === scanKey) return;
    scanInFlight.current = scanKey;
    setAdding(true);
    void getProduct(draft.client, productId)
      .then((product) => addProduct(product, scanKey))
      .then(() => router.setParams({ productId: '', scanKey: '' }))
      .catch((failure: Error) => draft.setError(failure.message))
      .finally(() => {
        scanInFlight.current = '';
        setAdding(false);
      });
    // The durable event marker prevents replay after a restart; callbacks read the current store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, scanKey, draft.store]);

  // Opened from a customer profile: start with that customer.
  const wanted = useQuery({
    queryKey: draft.key('customer', { id: wantedCustomer ?? '' }),
    queryFn: () => getCustomer(draft.client, wantedCustomer!),
    enabled: Boolean(wantedCustomer),
  });
  const prefill = prefillAction(form, draft.record?.phase, wanted.data);
  useEffect(() => {
    if (prefill === 'fill' && form && wanted.data) draft.edit({ ...form, customerId: wanted.data.id, customerName: wanted.data.name });
    // Only when the customer arrives or the draft is empty; a draft for someone else is kept.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill, wanted.data?.id]);

  if (!draft.session.can('orders.create')) return <Redirect href="/(tabs)/sell" />;
  const discard = () =>
    Alert.alert('Discard saved form?', 'This removes this phone’s unsaved order.', [
      { text: 'Keep form', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void draft.discard().catch((error: Error) => draft.setError(error.message)) },
    ]);
  const another = () => void draft.discard().catch((err: Error) => draft.setError(err.message));
  const submit = (asDraft: boolean) =>
    draft.mutation.mutate({
      build: (value, key) => buildOrderPayload(value, key, asDraft),
      send: async (payload, original) => {
        if (draft.session.mode === 'cloud') {
          const action = await enqueueCloudAction({
            type: 'sales_order.create',
            submissionKey: payload.idempotencyKey,
            branchId: draft.scope.branchId,
            payload: { ...payload },
            summary: `Order · ${original.customerName || 'Walk-in'}`,
          });
          return { kind: 'queued', actionId: action.id };
        }
        return { kind: 'order', order: await createOrder(draft.client, payload) };
      },
    });
  /** Same checks as the save (buildOrderPayload), shown before the review sheet. */
  const review = () => {
    if (!form) return;
    setReviewError('');
    try {
      // Review shows the figures exactly as they will be sent (validated, two decimals).
      setReviewed(buildOrderPayload(form, 'review-check', false));
      setReviewing(true);
    } catch (failure) {
      setReviewError((failure as Error).message);
    }
  };
  const editLine = (index: number, patch: Partial<OrderForm['items'][number]>) =>
    form && change('items', form.items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const result = draft.record?.result;
  const busy = adding || creating;

  /* ---------- After saving ---------- */
  if (result?.kind === 'queued' || result?.kind === 'order')
    return (
      <>
        <Stack.Screen options={{ title: 'Order saved' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
            {result.kind === 'queued' ? (
              <OutboxStatus id={result.actionId} />
            ) : (
              <MoneyHero label={`${result.order.orderNumber} · total from PC`} value={formatMoney(result.order.totalAmount, result.order.currency)}>
                <HeroChips
                  chips={[
                    { label: `Paid ${formatMoney(result.order.paidAmount, result.order.currency)}`, tone: 'success' },
                    ...(Number(orderLeft(result.order)) > 0 ? [{ label: `Left ${formatMoney(orderLeft(result.order), result.order.currency)}`, tone: 'warning' as const }] : []),
                    { label: `VAT ${formatMoney(result.order.vatAmount, result.order.currency)}` },
                  ]}
                />
              </MoneyHero>
            )}
            <PrimaryButton label="Start another" icon={RotateCcw} variant="outline" onPress={another} />
          </ScrollView>
          {result.kind === 'order' ? (
            <DockedBar>
              <PrimaryButton label="View order" icon={Receipt} onPress={() => router.push({ pathname: '/(tabs)/sell/order/[id]', params: { id: result.order.id } })} />
            </DockedBar>
          ) : null}
        </View>
      </>
    );

  /* ---------- The form ---------- */
  return (
    <>
      <Stack.Screen
        options={{
          title: 'New order',
          headerRight: () => (form && !locked ? <HeaderIcon label="Discard form" icon={Trash2} onPress={discard} /> : null),
        }}
      />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {!draft.record ? (
            draft.error ? (
              <InlineError message={draft.error} />
            ) : (
              <View className="overflow-hidden rounded-2xl border border-border">
                <EntityRowSkeleton count={2} />
              </View>
            )
          ) : null}
          {form ? (
            <>
              {draft.error ? <InlineError message={draft.error} /> : null}
              {locked ? <InlineError message="This may already be saved. Retry gets the same record." /> : null}
              {reviewError ? <InlineError message={reviewError} /> : null}
              {prefill === 'offer' && wanted.data ? (
                <View className="flex-row items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <Text className="flex-1 text-sm text-amber-700" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {`Draft is for ${form.customerName || 'another customer'}`}
                  </Text>
                  <ChoiceChip label={`Use ${wanted.data.name}`} selected={false} onPress={() => draft.edit({ ...form, customerId: wanted.data!.id, customerName: wanted.data!.name })} />
                </View>
              ) : null}

              <View pointerEvents={locked || busy ? 'none' : 'auto'} className={cn('gap-4', locked && 'opacity-60')}>
                <FormBlock title="Customer">
                  {form.customerId ? (
                    <View className="flex-row items-center gap-3">
                      <Avatar name={form.customerName} />
                      <Text numberOfLines={1} className="min-w-0 flex-1 font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                        {form.customerName}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Remove customer"
                        onPress={() => draft.edit({ ...form, customerId: '', customerName: '' })}
                        className="h-10 w-10 items-center justify-center rounded-full active:bg-muted"
                      >
                        <X size={18} color={colors['slate-500']} />
                      </Pressable>
                    </View>
                  ) : (
                    <Text className="text-sm text-muted-foreground">Walk-in unless you choose</Text>
                  )}
                  <View className="flex-row flex-wrap gap-2">
                    <ChoiceChip label={form.customerId ? 'Change' : 'Choose customer'} selected={false} onPress={() => setPicker('customer')} />
                    {draft.session.can('customers.create') && !cloudMode() ? (
                      <ChoiceChip label="New customer" selected={false} onPress={() => setPicker('create')} />
                    ) : null}
                  </View>
                </FormBlock>

                <FormBlock title={`Items · ${form.items.length}`} hint="The PC works out totals and VAT">
                  {form.items.map((line, index) => (
                    <View key={index} className="gap-2 rounded-xl border border-border p-3">
                      <View className="flex-row items-start gap-2">
                        <View className="min-w-0 flex-1">
                          <Text numberOfLines={2} className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                            {line.name}
                          </Text>
                          {productCode(line) ? <Text className="text-xs text-muted-foreground">{productCode(line)}</Text> : null}
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${line.name}`}
                          onPress={() => change('items', form.items.filter((_, i) => i !== index))}
                          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
                        >
                          <Trash2 size={17} color={colors['red-600']} />
                        </Pressable>
                      </View>
                      <View className="flex-row gap-2">
                        <LineField label="Qty" value={line.quantity} keyboardType="number-pad" onChange={(value) => editLine(index, { quantity: value })} />
                        <LineField label={`Price ${form.currency}`} value={line.unitPrice} onChange={(value) => editLine(index, { unitPrice: value })} wide />
                        <LineField label="Discount" value={line.discountAmount} onChange={(value) => editLine(index, { discountAmount: value })} />
                      </View>
                    </View>
                  ))}
                  <View className="flex-row gap-2">
                    <ChoiceChip label="Search" selected={false} onPress={() => setPicker('product')} />
                    <ChoiceChip label="Scan" selected={false} onPress={() => router.push('/scan')} />
                    {adding ? <Text className="self-center text-xs text-muted-foreground">Adding…</Text> : null}
                  </View>
                </FormBlock>

                <FormBlock title="Sale">
                  <View className="flex-row flex-wrap gap-2">
                    {(['USD', 'LBP'] as const).map((currency) => (
                      <ChoiceChip key={currency} label={currency} selected={form.currency === currency} onPress={() => change('currency', currency)} />
                    ))}
                  </View>
                  <View className="flex-row flex-wrap gap-2">
                    {channelLabels.map(([value, label]) => (
                      <ChoiceChip key={value} label={label} selected={form.salesChannel === value} onPress={() => change('salesChannel', value)} />
                    ))}
                  </View>
                  <View className="flex-row">
                    <DateField testID="order-date" label="Order date" value={form.orderDate} disabled={locked} onChange={(value) => change('orderDate', value)} />
                  </View>
                </FormBlock>

                <FormBlock title="Payment now" hint="Anything left becomes a debt">
                  <AppInput label={`Amount received (${form.currency})`} value={form.paidAmount} keyboardType="decimal-pad" editable={!locked} onChangeText={(value) => change('paidAmount', value)} />
                  <View className="flex-row">
                    <DateField testID="order-debt-due" label="Debt due" value={form.debtDueDate} optional quick="future" disabled={locked} onChange={(value) => change('debtDueDate', value)} />
                  </View>
                </FormBlock>

                {form.salesChannel !== 'SHOP_DIRECT' ? (
                  <FormBlock title="Delivery">
                    <View className="flex-row">
                      <DateField testID="order-delivery-date" label="Delivery" value={form.deliveryDate} optional quick="future" onChange={(value) => change('deliveryDate', value)} />
                    </View>
                    <AppInput label={`Delivery fee (${form.currency})`} value={form.deliveryFee} keyboardType="decimal-pad" onChangeText={(value) => change('deliveryFee', value)} />
                    <View className="flex-row flex-wrap gap-2">
                      {deliveryTaxLabels.map(([value, label]) => (
                        <ChoiceChip key={value} label={label} selected={form.deliveryTaxTreatment === value} onPress={() => change('deliveryTaxTreatment', value)} />
                      ))}
                    </View>
                    <AppInput label="Address" value={form.deliveryAddress} onChangeText={(value) => change('deliveryAddress', value)} multiline />
                    <AppInput label="Delivery notes" value={form.deliveryNotes} onChangeText={(value) => change('deliveryNotes', value)} multiline />
                  </FormBlock>
                ) : null}
              </View>
            </>
          ) : null}
        </ScrollView>
        {form ? (
          <DockedBar>
            {locked ? (
              <PrimaryButton label="Retry original" icon={RotateCcw} loading={draft.mutation.isPending} onPress={() => submit(false)} />
            ) : (
              <>
                <PrimaryButton label="Save draft" icon={FileClock} variant="outline" disabled={busy} loading={draft.mutation.isPending} onPress={() => submit(true)} />
                <PrimaryButton testID="order-review" label="Review" icon={ClipboardCheck} disabled={busy} onPress={review} />
              </>
            )}
          </DockedBar>
        ) : null}
      </View>

      {form ? (
        <BottomSheet
          visible={reviewing}
          onClose={() => setReviewing(false)}
          title="Check the order"
          footer={
            <>
              <PrimaryButton label="Edit" variant="outline" onPress={() => setReviewing(false)} />
              <PrimaryButton
                testID="order-confirm"
                label="Confirm"
                loading={draft.mutation.isPending}
                onPress={() => {
                  setReviewing(false);
                  submit(false);
                }}
              />
            </>
          }
        >
          <View className="gap-3">
            <InfoRows
              rows={[
                ['Customer', form.customerName || 'Walk-in'],
                ['Channel', channelLabels.find(([value]) => value === form.salesChannel)?.[1]],
                ['Date', displayDate(form.orderDate)],
                ['Currency', form.currency],
                ['Received now', reviewed ? formatMoney(reviewed.paidAmount, reviewed.currency) : null],
                ['Debt due', form.debtDueDate ? displayDate(form.debtDueDate) : null],
                ['Delivery', form.salesChannel !== 'SHOP_DIRECT' ? [displayDate(form.deliveryDate), form.deliveryAddress].filter(Boolean).join(' · ') || null : null],
              ]}
            />
            {reviewed ? (
              <View className="overflow-hidden rounded-2xl border border-border bg-card">
                {reviewed.items.map((item, index) => (
                  <View key={index} className={cn('gap-0.5 px-4 py-3', index > 0 && 'border-t border-border')}>
                    <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                      {form.items[index]?.name ?? ''}
                    </Text>
                    <Text className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                      {reviewLine(item, reviewed.currency)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            <Text className="text-[13px] text-muted-foreground">The PC calculates the total and VAT.</Text>
          </View>
        </BottomSheet>
      ) : null}

      <BottomSheet
        title={picker === 'product' ? 'Products' : picker === 'create' ? 'New customer' : 'Customers'}
        visible={Boolean(picker)}
        onClose={() => {
          if (!creating) setPicker(null);
        }}
        scrollable={picker === 'create'}
      >
        {draft.error ? <InlineError message={draft.error} /> : null}
        {picker === 'product' ? (
          <View style={{ height: Math.max(220, Math.min(560, height * 0.7)) }}>
            <ProductPicker onSelect={(product) => void addProduct(product).catch((failure: Error) => draft.setError(failure.message))} />
          </View>
        ) : null}
        {picker === 'customer' ? (
          <View style={{ height: Math.max(220, Math.min(560, height * 0.7)) }}>
            <CustomersScreen
              onSelect={(customerId, customerName) => {
                if (form) draft.edit({ ...form, customerId, customerName });
                setPicker(null);
              }}
            />
          </View>
        ) : null}
        {picker === 'create' && form ? (
          <View className="gap-3">
            {(['name', 'phone', 'address', 'notes'] as const).map((field) => (
              <AppInput
                key={field}
                label={field.charAt(0).toUpperCase() + field.slice(1)}
                value={form.newCustomer[field]}
                editable={!creating}
                keyboardType={field === 'phone' ? 'phone-pad' : 'default'}
                onChangeText={(value) => change('newCustomer', { ...form.newCustomer, [field]: value })}
              />
            ))}
            <AppButton
              cloudWrite
              label="Save customer"
              icon="person-add-outline"
              loading={creating}
              onPress={() => {
                let payload;
                try {
                  payload = buildCustomerPayload(form.newCustomer);
                } catch (failure) {
                  draft.setError((failure as Error).message);
                  return;
                }
                setCreating(true);
                void createCustomer(draft.client, payload)
                  .then(async (customer) => {
                    const current = draft.store?.current.form;
                    if (current)
                      await draft.store?.edit({
                        ...current,
                        customerId: customer.id,
                        customerName: customer.name,
                        newCustomer: { name: '', phone: '', address: '', notes: '' },
                      });
                    await queryClient.invalidateQueries({ queryKey: queryKeys.scope(draft.scope) });
                    setPicker(null);
                  })
                  .catch((failure: Error) => {
                    draft.setError(`${failure.message} Search customers before creating again if the response was interrupted.`);
                    setPicker('customer');
                  })
                  .finally(() => setCreating(false));
              }}
            />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}

/** Small labelled input for one order line (qty, price, discount). */
function LineField({
  label,
  value,
  onChange,
  keyboardType = 'decimal-pad',
  wide,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  keyboardType?: 'decimal-pad' | 'number-pad';
  wide?: boolean;
}) {
  return (
    <View className={cn('gap-1', wide ? 'flex-[1.4]' : 'flex-1')}>
      <Text className="text-[11px] text-muted-foreground">{label}</Text>
      <TextInput
        maxFontSizeMultiplier={FONT_SCALE_CAP}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType}
        className="h-11 rounded-xl bg-muted px-3 font-sans-semibold text-base text-foreground"
        style={{ fontVariant: ['tabular-nums'] }}
      />
    </View>
  );
}
