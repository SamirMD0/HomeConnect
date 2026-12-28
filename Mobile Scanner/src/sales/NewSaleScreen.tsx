import { useEffect, useMemo, useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { ClipboardCheck, Minus, Plus, Receipt, RotateCcw, Trash2, X } from 'lucide-react-native';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { ProductRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import {
  dueIn,
  money,
  paidTotal,
  placeProblems,
  lineStockBranch,
  depositTotal,
  dropAutoPayments,
  isEmptyAuto,
  currentDeposits,
  followCash,
  priceIn,
  priceSignature,
  saleTotal,
  startCash,
  suggestSource,
  type ChequeDraft,
  type PaymentMethod,
  type SaleCurrency,
  type SaleLine,
  type SalePayment,
} from '@shared/new-sale-model';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { DateField } from '../kit/DateField';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { CustomersScreen } from '../lookup/screens/CustomersScreen';
import { getProduct } from '../api/catalog-api';
import { createNewSale } from '../api/sales-write-api';
import { queryKeys } from '../query/keys';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { localDate } from '../lookup/filters';
import { ProductPicker } from './ProductPicker';
import { useSalesDraft } from './useSalesDraft';
import { QuickCustomerForm } from '../customers/QuickCustomerForm';
import { channelLabels } from './new-order-model';
import { orderLeft } from './order-model';
import {
  buildPhoneSalePayload,
  defaultBox,
  lostDeposits,
  phoneSaleProblems,
  withCustomer,
  productStock,
  sourceLabel,
  sourceOptions,
  withPlaces,
  salePlaceRefs,
  placeReadProblems,
  splitLine,
  withSource,
  type PhoneSale,
  type PhoneSalePayload,
  type SaleCustomer,
} from './new-sale-phone';
import { SaleDeposits, useSaleDeposits } from '../deposits/SaleDeposits';
import { useNewSaleData, usePaymentBoxes } from './useNewSaleData';
import { useProductPlaces, placeName } from '../stock/places';
import { PlaceField } from '../stock/PlaceField';
import { CheckRow } from '../screens/CheckRow';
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

const METHODS: [PaymentMethod, string][] = [
  ['CASH', 'Cash'],
  ['CARD', 'Card'],
  ['BANK_TRANSFER', 'Transfer'],
  ['CHECK', 'Cheque'],
];

/**
 * M10 New sale: Quick sale (walk-in, paid in full now) or Invoice (named
 * customer, partly paid or on account, delivery, stock from another place).
 * Each payment shows the box it goes into. The PC checks everything again
 * and does the sums that count; away from the shop the sale waits in the
 * outbox until the PC takes it.
 */
export function NewSaleScreen() {
  const draft = useSalesDraft<PhoneSale, PhoneSalePayload>('sale'),
    router = useRouter(),
    colors = useColors(),
    queryClient = useQueryClient(),
    data = useNewSaleData();
  const { productId, scanKey, customerId: wantedCustomer } = useLocalSearchParams<{ productId?: string; scanKey?: string; customerId?: string }>();
  const [picker, setPicker] = useState<'customer' | 'product' | 'create' | null>(null),
    [reviewing, setReviewing] = useState(false),
    [belowAgreed, setBelowAgreed] = useState<string | null>(null),
    [adding, setAdding] = useState(false),
    scanInFlight = useRef('');
  const { height } = useWindowDimensions();
  const sale = draft.record?.form,
    locked = draft.record?.phase === 'submitted' || draft.mutation.isPending;
  const branchNames = useMemo(
    () => Object.fromEntries(draft.session.branch.branches.map((branch: { id: string; name: string }) => [branch.id, branch.name])),
    [draft.session.branch.branches]
  ) as Record<string, string>;
  const sellingBranchId = data.branchId;
  const available = useSaleDeposits(sale?.customerId ?? null, sellingBranchId);
  const placesOf = useProductPlaces(sale ? salePlaceRefs(sale.lines, sellingBranchId) : []);
  // The sale as it is checked: the draft's stock with the places as they are now.
  const placed = (value: PhoneSale) => withPlaces(value.stock ?? {}, value.lines, sellingBranchId, placesOf);
  const saleStockProblems = (value: PhoneSale) => [
    ...placeReadProblems(value.lines, sellingBranchId, placesOf),
    ...phoneSaleProblems(value, data.lbpRate, data.canInvoice, placed(value), sellingBranchId),
  ];
  const depositProblems = (value: PhoneSale) => (lostDeposits(value, available.rows).length ? ['Remove the deposit that can no longer be used.'] : []);
  const change = (patch: Partial<PhoneSale>) => {
    if (sale) draft.edit(followCash({ ...sale, ...patch }, data.lbpRate));
  };
  const chooseCustomer = (customer: SaleCustomer | null) => {
    const current = draft.store?.current.form ?? sale;
    if (current) draft.edit(followCash(withCustomer(current, customer), data.lbpRate));
  };

  const addProduct = async (product: ProductRead, eventKey?: string) => {
    const current = draft.store?.current.form;
    if (!current || draft.store?.current.phase !== 'editing') throw new Error('Finish the current sale before adding products.');
    if (!product.isActive) throw new Error('Archived products cannot be sold.');
    if (current.lines.length >= 50) throw new Error('A sale can have at most 50 lines.');
    const existing = current.lines.findIndex((line) => line.productId === product.id);
    const stock = productStock(product, branchNames);
    if (existing >= 0) {
      const lines = current.lines.map((line, index) => (index === existing ? { ...line, quantity: Math.min(999, line.quantity + 1) } : line));
      await draft.store.edit(followCash({ ...current, lines, stock: { ...current.stock, [product.id]: stock }, lastScanKey: eventKey ?? current.lastScanKey }, data.lbpRate));
      setPicker(null);
      return;
    }
    const price = product.pricing?.pricingAvailable ? (product.pricing.cashPrice ?? '0.00') : (product.netPrice ?? product.price ?? '0.00');
    const suggested = product.trackStock ? suggestSource(1, sellingBranchId, stock.length ? stock : undefined) : { stockSource: 'HERE' as const, stockBranchId: null };
    const source = current.mode === 'QUICK' && suggested.stockSource === 'WAITING' ? { stockSource: 'HERE' as const, stockBranchId: null } : suggested;
    const line: SaleLine = {
      key: Crypto.randomUUID(),
      productId: product.id,
      name: product.name,
      sku: product.sku,
      model: product.model ?? null,
      trackStock: product.trackStock,
      quantity: 1,
      unitPrice: priceIn(current.currency, price, (product.priceCurrency ?? 'USD') as SaleCurrency, data.lbpRate),
      ...source,
    };
    await draft.store.edit(followCash({ ...current, lines: [...current.lines, line], stock: { ...current.stock, [product.id]: stock }, lastScanKey: eventKey ?? current.lastScanKey }, data.lbpRate));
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
    // The durable scan marker stops a replay after a restart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, scanKey, draft.store]);

  useEffect(() => {
    // Opened from a customer profile: an empty sale starts as that customer's invoice or sale.
    if (!wantedCustomer || !sale || draft.record?.phase !== 'editing' || sale.customerId) return;
    void import('../api/customers-api')
      .then(({ getCustomer }) => getCustomer(draft.client, wantedCustomer))
      .then((customer) => {
        const current = draft.store?.current.form;
        if (current && !current.customerId) void draft.store?.edit({ ...current, customerId: customer.id, customerName: customer.name });
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedCustomer, Boolean(sale)]);

  useEffect(() => {
    // What a chosen deposit pays changes when some of it is used elsewhere, or with today's rate. A sale the PC refused opens again with what is left now.
    if (!sale?.deposits?.length || draft.record?.phase !== 'editing') return;
    const next = followCash(currentDeposits(sale, available.rows), data.lbpRate);
    // Saved without draft.edit, which would clear why the PC refused the sale.
    if (next !== sale) void draft.store?.edit(next).catch((failure: Error) => draft.setError(failure.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.lbpRate, Boolean(sale), draft.record?.phase, available.rows?.map((row) => `${row.id}:${row.free}`).join()]);

  if (!draft.session.can('orders.create')) return <Redirect href="/(tabs)/sell" />;

  const total = sale ? saleTotal(sale.lines, sale.mode === 'INVOICE' && sale.salesChannel !== 'SHOP_DIRECT' ? sale.deliveryFee : '0') : 0;
  const paid = sale ? paidTotal(sale.payments, sale.currency, data.lbpRate) : 0;
  const fromDeposits = sale ? depositTotal(sale, data.lbpRate) : 0;
  const remaining = total - paid - fromDeposits;
  const problems = sale ? [...(sellingBranchId ? [] : ['Choose a branch first.']), ...saleStockProblems(sale), ...(locked ? [] : depositProblems(sale))] : [];
  const checked = sale ? placed(sale) : {};
  const shortPlaces = sale ? placeProblems(sale.lines, sellingBranchId, (id) => checked[id]) : {};
  const editLine = (index: number, patch: Partial<SaleLine>) =>
    sale && change({ lines: sale.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  const editPayment = (index: number, patch: Partial<SalePayment>) =>
    sale && change({ payments: sale.payments.map((payment, i) => (i === index ? { ...payment, ...patch, ...('amount' in patch || 'method' in patch || 'currency' in patch ? { auto: false } : {}) } : payment)) });
  const addPayment = (currency: SaleCurrency) =>
    sale &&
    change({
      payments: [...sale.payments.map((payment) => (payment.auto ? { ...payment, auto: false } : payment)), { key: Crypto.randomUUID(), method: 'CASH', currency, amount: dueIn(currency, remaining, sale.currency, data.lbpRate), boxId: '' }],
    });
  const setMode = (mode: PhoneSale['mode']) => {
    if (!sale) return;
    // A quick sale leaves now: lines waiting or transferred first go back to here.
    const lines = mode === 'QUICK' ? sale.lines.map((line) => (line.stockSource === 'WAITING' || line.stockSource === 'TRANSFER' ? { ...line, stockSource: 'HERE' as const, stockBranchId: null, warehouseId: null } : line)) : sale.lines;
    const next = { ...sale, mode, lines, ...(mode === 'QUICK' ? { salesChannel: 'SHOP_DIRECT' as const, debtDueDate: '' } : {}) };
    // Quick starts the automatic cash payment again; an invoice never keeps one (it would be paid in full silently).
    draft.edit(followCash(mode === 'QUICK' ? startCash(next, Crypto.randomUUID(), data.lbpRate) : dropAutoPayments(next), data.lbpRate));
  };
  const pressCash = () => {
    if (!sale) return;
    draft.edit(followCash(startCash(withCustomer(sale, null), Crypto.randomUUID(), data.lbpRate), data.lbpRate));
  };
  const discard = () =>
    Alert.alert('Discard this sale?', 'This removes the unsaved sale from this phone.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void draft.discard().catch((error: Error) => draft.setError(error.message)) },
    ]);
  const submit = () =>
    draft.mutation.mutate({
      build: (value, key) => {
        const found = [...(sellingBranchId ? [] : ['Choose a branch first.']), ...saleStockProblems(value), ...depositProblems(value)];
        if (found.length) throw new Error(found[0]);
        // The sale happens when it is confirmed: today's date, with the rate the screen showed (kept on retry).
        return buildPhoneSalePayload({ ...value, orderDate: localDate(), confirmBelowMinimum: data.isAdmin && belowAgreed === priceSignature(value) }, key, data.lbpRate);
      },
      send: async (payload, original) => {
        if (draft.session.mode === 'cloud') {
          const action = await enqueueCloudAction({
            type: 'sales_order.new_sale',
            submissionKey: payload.idempotencyKey,
            branchId: draft.scope.branchId,
            payload: { ...payload },
            summary: `${original.mode === 'QUICK' ? 'Quick sale' : 'Invoice'} · ${original.customerName || 'Cash customer'}`,
          });
          return { kind: 'queued', actionId: action.id };
        }
        // A customer queued away from the shop has no PC id yet: the PC must add them first.
        if (payload.customerActionId) throw new Error('The new customer has not reached the shop PC yet. Choose them again once this phone has synced.');
        return { kind: 'order', order: await createNewSale(draft.client, payload) };
      },
    });
  const result = draft.record?.result;
  const busy = adding;

  /* ---------- After saving ---------- */
  if (result?.kind === 'queued' || result?.kind === 'order')
    return (
      <>
        <Stack.Screen options={{ title: 'Sale saved' }} />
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
                  ]}
                />
              </MoneyHero>
            )}
            <PrimaryButton label="New sale" icon={RotateCcw} variant="outline" onPress={() => void draft.discard().catch((err: Error) => draft.setError(err.message))} />
          </ScrollView>
          {result.kind === 'order' ? (
            <DockedBar>
              <PrimaryButton label="View sale" icon={Receipt} onPress={() => router.push({ pathname: '/(tabs)/sell/order/[id]', params: { id: result.order.id } })} />
            </DockedBar>
          ) : null}
        </View>
      </>
    );

  /* ---------- The sale ---------- */
  return (
    <>
      <Stack.Screen
        options={{
          title: 'New sale',
          headerRight: () => (sale && !locked ? <HeaderIcon label="Discard sale" icon={Trash2} onPress={discard} /> : null),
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
          {sale ? (
            <>
              {draft.error ? <InlineError message={draft.error} /> : null}
              {locked ? <InlineError message="This may already be saved. Retry sends the same sale." /> : null}
              <View pointerEvents={locked || busy ? 'none' : 'auto'} className={cn('gap-4', locked && 'opacity-60')}>
                <FormBlock title="Sale" hint={data.canInvoice ? 'Quick sale is paid in full now. An invoice can be paid later.' : 'Quick sale, paid in full now. Invoices are made by an accountant or an admin.'}>
                  <View className="flex-row flex-wrap gap-2">
                    <ChoiceChip label="Quick sale" selected={sale.mode === 'QUICK'} onPress={() => setMode('QUICK')} />
                    {data.canInvoice ? <ChoiceChip label="Invoice" selected={sale.mode === 'INVOICE'} onPress={() => setMode('INVOICE')} /> : null}
                  </View>
                  <View className="flex-row flex-wrap items-center gap-2">
                    {(['USD', 'LBP'] as const).map((currency) => (
                      <ChoiceChip
                        key={currency}
                        label={currency}
                        selected={sale.currency === currency}
                        onPress={() => (sale.lines.length || sale.payments.some((payment) => !payment.auto) ? draft.setError('Remove the lines and payments to change the sale currency.') : change({ currency }))}
                      />
                    ))}
                    <Text className="text-xs text-muted-foreground">
                      {data.lbpRate ? `Today 1 USD = ${data.lbpRate.toLocaleString('en-US')} LBP` : 'No rate for today on this phone'}
                    </Text>
                  </View>
                  <Text className="text-xs text-muted-foreground">{`Selling branch: ${branchNames[sellingBranchId] ?? 'none'}`}</Text>
                </FormBlock>

                <FormBlock title="Customer" hint={sale.mode === 'QUICK' ? 'Cash unless you choose a customer' : 'Needed for an invoice'}>
                  {sale.customerId || sale.customerActionId ? (
                    <View className="flex-row items-center gap-3">
                      <Avatar name={sale.customerName} />
                      <Text numberOfLines={1} className="min-w-0 flex-1 font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                        {sale.customerName}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Remove customer"
                        onPress={() => chooseCustomer(null)}
                        className="h-10 w-10 items-center justify-center rounded-full active:bg-muted"
                      >
                        <X size={18} color={colors['slate-500']} />
                      </Pressable>
                    </View>
                  ) : null}
                  {sale.customerActionId && !sale.customerId ? (
                    <Text className="text-xs text-muted-foreground">New customer: the shop PC adds them first, then saves this sale.</Text>
                  ) : null}
                  {sale.customerId ? <SaleDeposits available={available} used={sale.deposits ?? []} onChange={(deposits) => change({ deposits })} /> : null}
                  <View className="flex-row flex-wrap gap-2">
                    {sale.mode === 'QUICK' ? <ChoiceChip label="Cash" selected={!sale.customerId && !sale.customerActionId} onPress={pressCash} /> : null}
                    <ChoiceChip label={sale.customerId || sale.customerActionId ? 'Change' : 'Choose customer'} selected={false} onPress={() => setPicker('customer')} />
                    {draft.session.can('customers.create') ? <ChoiceChip label="New customer" selected={false} onPress={() => setPicker('create')} /> : null}
                  </View>
                </FormBlock>

                <FormBlock title={`Items · ${sale.lines.length}`} hint="Stock is shown per place. Not in the list? Ask an admin to add it.">
                  {sale.lines.map((line, index) => {
                    const stock = (line.productId && sale.stock?.[line.productId]) || [];
                    const places = placesOf(line.productId, lineStockBranch(line, sellingBranchId));
                    const short = shortPlaces[line.key];
                    return (
                      <View key={line.key} className="gap-2 rounded-xl border border-border p-3">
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
                            onPress={() => change({ lines: sale.lines.filter((_, i) => i !== index) })}
                            className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
                          >
                            <Trash2 size={17} color={colors['red-600']} />
                          </Pressable>
                        </View>
                        <View className="flex-row items-end gap-2">
                          <View className="flex-row items-center gap-1">
                            <StepButton label="One less" icon="minus" onPress={() => editLine(index, { quantity: Math.max(1, line.quantity - 1) })} />
                            <Text className="w-9 text-center font-sans-semibold text-base" style={{ fontVariant: ['tabular-nums'] }}>
                              {line.quantity}
                            </Text>
                            <StepButton label="One more" icon="plus" onPress={() => editLine(index, { quantity: Math.min(999, line.quantity + 1) })} />
                          </View>
                          <LineField label={`Price ${sale.currency}`} value={line.unitPrice} onChange={(value) => editLine(index, { unitPrice: value })} />
                          <Text className="pb-3 text-sm font-sans-semibold" style={{ fontVariant: ['tabular-nums'] }}>
                            {money(Math.round(Number(line.unitPrice || 0) * 100) * line.quantity, sale.currency)}
                          </Text>
                        </View>
                        {line.productId && line.trackStock ? (
                          <>
                            {stock.length ? (
                              <Text className="text-xs text-muted-foreground">
                                {stock.map((row) => `${row.id === sellingBranchId ? 'Here' : row.name}: ${row.quantity}`).join(' · ')}
                              </Text>
                            ) : null}
                            <View className="flex-row flex-wrap gap-2">
                              {sourceOptions(sale.mode, sellingBranchId, stock, line.quantity).map((option) => (
                                <ChoiceChip
                                  key={`${option.stockSource}:${option.stockBranchId ?? ''}`}
                                  label={sourceLabel(option, branchNames)}
                                  selected={line.stockSource === option.stockSource && (line.stockBranchId ?? null) === option.stockBranchId}
                                  onPress={() => editLine(index, withSource(line, option))}
                                />
                              ))}
                            </View>
                            {lineStockBranch(line, sellingBranchId) ? (
                              <PlaceField places={places} value={line.warehouseId ?? ''} onChange={(warehouseId) => editLine(index, { warehouseId: warehouseId || null })} />
                            ) : null}
                            {short && !short.gone ? (
                              <View className="gap-2">
                                <Text accessibilityRole="alert" className="text-sm text-destructive" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                                  {`${short.name ?? 'Shop floor'} holds ${short.held}; ${short.lines > 1 ? `the ${short.lines} lines from it need` : 'this line needs'} ${short.needed}.`}
                                </Text>
                                {short.lines === 1 && short.held > 0 && sale.lines.length < 50 ? (
                                  <View className="flex-row">
                                    <ChoiceChip label="Split into two lines" selected={false} onPress={() => change({ lines: splitLine(sale.lines, line.key, short.held, Crypto.randomUUID()) })} />
                                  </View>
                                ) : null}
                              </View>
                            ) : null}
                          </>
                        ) : null}
                      </View>
                    );
                  })}
                  <View className="flex-row gap-2">
                    <ChoiceChip label="Search" selected={false} onPress={() => setPicker('product')} />
                    <ChoiceChip label="Scan" selected={false} onPress={() => router.push('/scan')} />
                    {adding ? <Text className="self-center text-xs text-muted-foreground">Adding…</Text> : null}
                  </View>
                </FormBlock>

                {sale.mode === 'INVOICE' ? (
                  <FormBlock title="Invoice">
                    <View className="flex-row flex-wrap gap-2">
                      {channelLabels.map(([value, label]) => (
                        <ChoiceChip key={value} label={label} selected={sale.salesChannel === value} onPress={() => change({ salesChannel: value })} />
                      ))}
                    </View>
                    <View className="flex-row">
                      <DateField testID="sale-debt-due" label="Due date for what is left" value={sale.debtDueDate} optional quick="future" disabled={locked} onChange={(value) => change({ debtDueDate: value })} />
                    </View>
                    {sale.salesChannel !== 'SHOP_DIRECT' ? (
                      <>
                        <View className="flex-row">
                          <DateField testID="sale-delivery-date" label="Delivery" value={sale.deliveryDate} optional quick="future" onChange={(value) => change({ deliveryDate: value })} />
                        </View>
                        <AppInput label={`Delivery fee (${sale.currency})`} value={sale.deliveryFee} keyboardType="decimal-pad" onChangeText={(value) => change({ deliveryFee: value })} />
                        <AppInput label="Address" value={sale.deliveryAddress} onChangeText={(value) => change({ deliveryAddress: value })} multiline />
                      </>
                    ) : null}
                  </FormBlock>
                ) : null}

                <FormBlock title="Payment now" hint="Each payment shows the box it goes into">
                  {sale.payments.map((payment, index) => isEmptyAuto(sale, payment) ? null : (
                    <PaymentRow
                      key={payment.key}
                      payment={payment}
                      customerName={sale.customerName}
                      onChange={(patch) => editPayment(index, patch)}
                      onRemove={() => change({ payments: sale.payments.filter((_, i) => i !== index) })}
                    />
                  ))}
                  <View className="flex-row flex-wrap gap-2">
                    <ChoiceChip label={`+ ${sale.currency}`} selected={false} onPress={() => addPayment(sale.currency)} />
                    {data.lbpRate ? (
                      <ChoiceChip label={`+ ${sale.currency === 'USD' ? 'LBP' : 'USD'}`} selected={false} onPress={() => addPayment(sale.currency === 'USD' ? 'LBP' : 'USD')} />
                    ) : null}
                  </View>
                </FormBlock>

                <MoneyHero label="Total" value={money(total, sale.currency)}>
                  <HeroChips
                    chips={[
                      { label: `Paid now ${money(paid, sale.currency)}`, tone: 'success' },
                      ...(fromDeposits ? [{ label: `Deposit used ${money(fromDeposits, sale.currency)}`, tone: 'success' as const }] : []),
                      ...(remaining > 0
                        ? [{ label: `${sale.mode === 'INVOICE' ? 'Left as debt' : 'Still due'} ${money(remaining, sale.currency)}`, tone: 'warning' as const }]
                        : remaining < 0
                          ? [{ label: `Too much ${money(-remaining, sale.currency)}`, tone: 'danger' as const }]
                          : []),
                    ]}
                  />
                </MoneyHero>
                {problems.length && sale.lines.length ? (
                  <View className="gap-1 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                    {problems.map((problem) => (
                      <Text key={problem} className="text-sm text-amber-700">
                        {problem}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            </>
          ) : null}
        </ScrollView>
        {sale ? (
          <DockedBar>
            {locked ? (
              <PrimaryButton label="Retry the same sale" icon={RotateCcw} loading={draft.mutation.isPending} onPress={submit} />
            ) : (
              <PrimaryButton testID="sale-review" label="Review" icon={ClipboardCheck} disabled={busy || problems.length > 0} onPress={() => setReviewing(true)} />
            )}
          </DockedBar>
        ) : null}
      </View>

      {sale ? (
        <BottomSheet
          visible={reviewing}
          onClose={() => setReviewing(false)}
          title={sale.mode === 'QUICK' ? 'Check the quick sale' : 'Check the invoice'}
          footer={
            <>
              <PrimaryButton label="Edit" variant="outline" onPress={() => setReviewing(false)} />
              <PrimaryButton
                testID="sale-confirm"
                label="Confirm"
                loading={draft.mutation.isPending}
                onPress={() => {
                  setReviewing(false);
                  submit();
                }}
              />
            </>
          }
        >
          <View className="gap-3">
            <InfoRows
              rows={[
                ['Customer', sale.customerName || 'Cash customer'],
                ['Branch', branchNames[sellingBranchId]],
                ['Total', money(total, sale.currency)],
                ['Deposit used', fromDeposits ? money(fromDeposits, sale.currency) : null],
                ['Paid now', money(paid, sale.currency)],
                ['Left as debt', remaining > 0 ? money(remaining, sale.currency) : null],
                ['Due', sale.debtDueDate ? displayDate(sale.debtDueDate) : null],
              ]}
            />
            <View className="overflow-hidden rounded-2xl border border-border bg-card">
              {sale.lines.map((line, index) => (
                <View key={line.key} className={cn('gap-0.5 px-4 py-3', index > 0 && 'border-t border-border')}>
                  <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {line.name}
                  </Text>
                  <Text className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                    {`${line.quantity} × ${money(Math.round(Number(line.unitPrice || 0) * 100), sale.currency)} · ${sourceLabel(line, branchNames)}`}
                    {placesOf(line.productId, lineStockBranch(line, sellingBranchId)).status === 'ready' ? ` · ${placeName(placesOf(line.productId, lineStockBranch(line, sellingBranchId)).data, line.warehouseId)}` : ''}
                  </Text>
                </View>
              ))}
            </View>
            {data.isAdmin ? (
              <CheckRow
                checked={belowAgreed === priceSignature(sale)}
                label="Sell below the minimum price"
                hint="Tick this if a price here is under the lowest allowed"
                onPress={() => setBelowAgreed((agreed) => (agreed === priceSignature(sale) ? null : priceSignature(sale)))}
              />
            ) : null}
            <Text className="text-[13px] text-muted-foreground">The PC checks the sale again and keeps the final figures.</Text>
          </View>
        </BottomSheet>
      ) : null}

      <BottomSheet
        title={picker === 'product' ? 'Products' : picker === 'create' ? 'New customer' : 'Customers'}
        visible={Boolean(picker)}
        onClose={() => setPicker(null)}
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
                chooseCustomer({ customerId, customerName });
                setPicker(null);
              }}
            />
          </View>
        ) : null}
        {picker === 'create' ? (
          <QuickCustomerForm
            context={{ cloud: draft.session.mode === 'cloud', client: draft.client }}
            onPicked={(pick) => {
              const current = draft.store?.current.form;
              if (current)
                void draft.store
                  ?.edit(followCash(withCustomer(current, { customerName: pick.customerName,
                    customerId: pick.kind === 'existing' ? pick.customerId : null, customerActionId: pick.kind === 'queued' ? pick.customerActionId : null }), data.lbpRate))
                  .then(() => (pick.kind === 'existing' ? queryClient.invalidateQueries({ queryKey: queryKeys.scope(draft.scope) }) : undefined))
                  .catch((failure: Error) => draft.setError(failure.message));
              setPicker(null);
            }}
          />
        ) : null}
      </BottomSheet>
    </>
  );
}

/** One payment: how, how much, and the box it goes into (never empty). */
function PaymentRow({
  payment,
  customerName,
  onChange,
  onRemove,
}: {
  payment: SalePayment;
  customerName: string;
  onChange: (patch: Partial<SalePayment>) => void;
  onRemove: () => void;
}) {
  const colors = useColors();
  const choices = usePaymentBoxes(payment.currency, payment.method);
  const options = Array.isArray(choices) ? choices : [];
  useEffect(() => {
    // The default box fills in, and a box that no longer fits is replaced.
    if (!Array.isArray(choices)) return;
    if (!payment.boxId || !choices.some((choice) => choice.id === payment.boxId)) {
      const next = defaultBox(choices);
      if (next !== payment.boxId) onChange({ boxId: next });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices, payment.boxId]);
  const cheque: ChequeDraft = payment.cheque ?? { number: '', bankName: '', partyName: customerName, issueDate: localDate(), dueDate: localDate() };
  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 font-sans-semibold text-[15px]">{`${payment.currency} payment`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Remove payment" onPress={onRemove} className="h-9 w-9 items-center justify-center rounded-full active:bg-muted">
          <Trash2 size={17} color={colors['red-600']} />
        </Pressable>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {METHODS.map(([method, label]) => (
          <ChoiceChip
            key={method}
            label={label}
            selected={payment.method === method}
            onPress={() => onChange({ method, boxId: '', ...(method === 'CHECK' ? { cheque } : { cheque: undefined }) })}
          />
        ))}
      </View>
      <AppInput label={`Amount (${payment.currency})`} value={payment.amount} keyboardType="decimal-pad" onChangeText={(amount) => onChange({ amount })} />
      <Text className="text-[11px] text-muted-foreground">Goes into</Text>
      {choices && !Array.isArray(choices) ? <InlineError message={choices.problem} /> : null}
      {!choices ? <Text className="text-xs text-muted-foreground">Loading boxes…</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        {options.map((choice) => (
          <ChoiceChip key={choice.id} label={choice.name} selected={payment.boxId === choice.id} onPress={() => onChange({ boxId: choice.id })} />
        ))}
      </View>
      {payment.method === 'CHECK' ? (
        <View className="gap-2">
          <AppInput label="Cheque number" value={cheque.number} onChangeText={(number) => onChange({ cheque: { ...cheque, number } })} />
          <AppInput label="Bank" value={cheque.bankName} onChangeText={(bankName) => onChange({ cheque: { ...cheque, bankName } })} />
          <AppInput label="Written by" value={cheque.partyName} onChangeText={(partyName) => onChange({ cheque: { ...cheque, partyName } })} />
          <View className="flex-row gap-2">
            <DateField label="Issued" value={cheque.issueDate} onChange={(issueDate) => onChange({ cheque: { ...cheque, issueDate } })} />
            <DateField label="Due" value={cheque.dueDate} quick="future" onChange={(dueDate) => onChange({ cheque: { ...cheque, dueDate } })} />
          </View>
          <CheckRow checked={cheque.allowDuplicate ?? false} label="Repeated cheque number" hint="Tick this if the number and bank are already recorded"
            onPress={() => onChange({ cheque: { ...cheque, allowDuplicate: !cheque.allowDuplicate } })} />
        </View>
      ) : null}
    </View>
  );
}

function StepButton({ label, icon, onPress }: { label: string; icon: 'plus' | 'minus'; onPress: () => void }) {
  const colors = useColors();
  const Icon = icon === 'plus' ? Plus : Minus;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="h-11 w-11 items-center justify-center rounded-xl bg-muted active:bg-slate-200">
      <Icon size={18} color={colors['slate-700']} />
    </Pressable>
  );
}

function LineField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <View className="flex-1 gap-1">
      <Text className="text-[11px] text-muted-foreground">{label}</Text>
      <TextInput
        maxFontSizeMultiplier={FONT_SCALE_CAP}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        className="h-11 rounded-xl bg-muted px-3 font-sans-semibold text-base text-foreground"
        style={{ fontVariant: ['tabular-nums'] }}
      />
    </View>
  );
}
