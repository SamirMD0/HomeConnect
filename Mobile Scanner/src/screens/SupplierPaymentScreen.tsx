import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Image, Platform, ScrollView, TextInput, View } from 'react-native';
import { Camera, Check, ChevronDown, ClipboardCheck, Image as ImageIcon, RotateCcw, Search } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { cloudMode } from '../offline/cloud-mode';
import { enqueueCloudAction, listOwnOutbox } from '../offline/outbox-runtime';
import {
  findEarlierLanPayment,
  findEarlierSupplierPayment,
  paymentAmount,
  rememberLanPayment,
} from '../suppliers/duplicate-payment';
import { OutboxStatus } from '../offline/OutboxStatus';
import { supplierPaymentAction, supplierBillAction } from '../offline/action-payloads';
import { Pressable } from '../ui/Pressable';
import { HcApiError } from '../api/hc-client';
import { clientFrom } from '../api/products-api';
import { PaymentMethod, recordSupplierPayment } from '../api/supplier-transactions-api';
import { listSuppliers, SupplierSummary } from '../api/suppliers-api';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { selectedBranchHeaders } from '../branches/branch-selection';
import { receiptQueue, uploadFailureMessage } from '../services/receipt-queue';
import { prepareReceiptPhoto } from '../services/receipt-photo';
import { ConnectionSettings } from '../types/scanner.types';
import { useColors } from '../theme/ThemeProvider';
import { localDate } from '../lookup/filters';
import {
  Avatar,
  BottomSheet,
  ChoiceChip,
  DockedBar,
  EntityRow,
  EntityRowSkeleton,
  FormBlock,
  InfoRows,
  InlineError,
  PrimaryButton,
  RowGroup,
  displayDate,
} from '../kit';

interface SupplierPaymentScreenProps {
  connection: ConnectionSettings;
  token: string;
  onDone: () => void;
  onSessionInvalid: () => Promise<void>;
}

type Step = 'PICK_SUPPLIER' | 'DETAILS' | 'REVIEW' | 'DONE';
type Currency = 'USD' | 'LBP';
type Banner = { tone: 'warning' | 'danger'; message: string };

const methods: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH_USD', label: 'Cash USD' },
  { value: 'CASH_LBP', label: 'Cash LBP' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
];

export function SupplierPaymentScreen({
  connection,
  token,
  onDone,
  onSessionInvalid,
}: SupplierPaymentScreenProps) {
  const client = useMemo(() => clientFrom(connection, token), [connection, token]);
  const [step, setStep] = useState<Step>('PICK_SUPPLIER');
  const [suppliers, setSuppliers] = useState<SupplierSummary[] | null>(null);
  const [filter, setFilter] = useState('');
  const [supplier, setSupplier] = useState<SupplierSummary | null>(null);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH_USD');
  const [note, setNote] = useState('');
  const [banner, setBanner] = useState<Banner | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  const [billMessage, setBillMessage] = useState<string | null>(null);
  const submissionKey = useRef<string | null>(null);
  const [cloudId, setCloudId] = useState<string | null>(null);
  const cloudBillGroup = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const rows = await listSuppliers(client);
        if (active) setSuppliers(rows);
      } catch (error) {
        if (!active) return;
        if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') await onSessionInvalid();
        else setBanner({ tone: 'danger', message: 'Could not load suppliers' });
      }
    })();
    return () => {
      active = false;
    };
  }, [client, onSessionInvalid]);

  const filteredSuppliers = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    if (!query) return suppliers ?? [];
    return (suppliers ?? []).filter(
      (row) => row.name.toLocaleLowerCase().includes(query) || row.phone?.includes(query)
    );
  }, [filter, suppliers]);

  const numericAmount = Number(amount);
  const validAmount =
    Number.isFinite(numericAmount) &&
    numericAmount > 0 &&
    (currency === 'USD' || Number.isInteger(numericAmount));
  const selectedMethod = methods.find((method) => method.value === paymentMethod)!;

  const chooseCurrency = (next: Currency) => {
    setCurrency(next);
    if (paymentMethod === 'CASH_USD' || paymentMethod === 'CASH_LBP') {
      setPaymentMethod(next === 'USD' ? 'CASH_USD' : 'CASH_LBP');
    }
  };

  const chooseMethod = (method: PaymentMethod) => {
    setPaymentMethod(method);
    if (method === 'CASH_USD') setCurrency('USD');
    if (method === 'CASH_LBP') setCurrency('LBP');
  };

  const addPage = async (source: 'camera' | 'gallery') => {
    try {
      const access =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!access.granted) {
        setBanner({
          tone: 'warning',
          message:
            source === 'camera'
              ? 'Allow camera access to photograph the bill'
              : 'Allow photo access to choose the bill',
        });
        return;
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsMultipleSelection: true,
              quality: 1,
            });
      if (result.canceled) return;
      const added: string[] = [];
      for (const photo of result.assets) added.push(await prepareReceiptPhoto(photo));
      setPages((items) => [...items, ...added]);
    } catch (error) {
      setBanner({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Could not add the photo',
      });
    }
  };

  /** Queue the bill pages, linked to the new payment, and try to send them now. */
  const attachBill = async (paymentId: string) => {
    if (!supplier || !pages.length) return;
    try {
      const queue = receiptQueue();
      const ids: string[] = [];
      let groupLeadId: string | undefined;
      for (const uri of pages) {
        const entry = await queue.enqueue({
          supplierId: supplier.id,
          supplierPurchaseId: null,
          supplierTransactionId: paymentId,
          ...(groupLeadId ? { groupLeadId } : {}),
          supplierPurchaseLabel: `${supplier.name} · Payment`,
          branchId: selectedBranchHeaders()['X-Branch-Scope'],
          serverUrl: client.baseUrl,
          sourceUri: uri,
          mime: 'image/jpeg',
        });
        ids.push(entry.id);
        groupLeadId ??= entry.id;
      }
      setPages([]);
      await queue.flush(client);
      const left = (await queue.listPending()).filter((entry) => ids.includes(entry.id));
      setBillMessage(
        left.length ? left.map(uploadFailureMessage).join(' ') : 'Bill photo attached'
      );
    } catch (error) {
      setBillMessage(
        error instanceof Error ? error.message : 'Bill photo saved on this phone. It will retry.'
      );
    }
  };

  const review = () => {
    if (!validAmount) {
      setBanner({
        tone: 'warning',
        message:
          currency === 'LBP' ? 'Enter a positive whole LBP amount' : 'Enter a positive amount',
      });
      return;
    }
    setBanner(null);
    setStep('REVIEW');
  };

  /**
   * The same supplier, amount and currency already paid from this phone in the
   * last 24 hours: ask before recording it a second time.
   */
  const confirmNotDuplicate = async () => {
    if (!supplier) return false;
    const identity = { supplierId: supplier.id, amount: paymentAmount(numericAmount, currency), currency };
    const earlier = cloudMode()
      ? findEarlierSupplierPayment(await listOwnOutbox(), identity)
      : findEarlierLanPayment(identity);
    if (!earlier) return true;
    const when = new Date(earlier.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const what = `${formatMoney(identity.amount, currency)} to ${supplier.name}`;
    const message = earlier.waiting
      ? `You already saved a payment of ${what} at ${when}. It is still waiting for the shop PC and will be recorded when it arrives. Record a second payment?`
      : `You already recorded a payment of ${what} at ${when}. Record a second payment?`;
    // react-native-web has no Alert dialog (browser preview).
    if (Platform.OS === 'web') return globalThis.confirm?.(`Already paid\n\n${message}`) ?? false;
    return new Promise<boolean>((resolve) =>
      Alert.alert(
        'Already paid',
        message,
        [
          { text: 'Don’t record', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Record again', style: 'destructive', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    );
  };

  const submit = async () => {
    if (!supplier || !validAmount || submitting) return;
    setSubmitting(true);
    setBanner(null);
    try {
      // Saving the remaining bill photos reuses the key: never ask twice.
      if (!submissionKey.current && !(await confirmNotDuplicate())) return;
      if (cloudMode()) {
        submissionKey.current ??= randomUUID();
        const action = await enqueueCloudAction({
          type: 'supplier_payment.create',
          submissionKey: submissionKey.current,
          payload: supplierPaymentAction({
            supplierId: supplier.id,
            amount: numericAmount,
            currency,
            paymentMethod,
            note,
          }),
          summary: `Supplier payment ${currency} ${amount} · ${supplier.name}`,
        });
        setCloudId(action.id);
        setStep('DONE');
        for (const uri of pages) {
          const bill = await enqueueCloudAction({
            type: 'supplier_bill.upload',
            submissionKey: `${submissionKey.current}:${uri}`,
            payload: supplierBillAction(supplier.id, undefined, cloudBillGroup.current),
            summary: `Bill photo · ${supplier.name}`,
            photo: { uri, mime: 'image/jpeg' },
          });
          cloudBillGroup.current ??= bill.id;
          setPages((items) => items.filter((page) => page !== uri));
        }
        if (cloudBillGroup.current)
          setBillMessage('Bill photos saved separately. Link them to the payment on the shop PC.');
        return;
      }
      const payment = await recordSupplierPayment(client, {
        supplierId: supplier.id,
        amount: numericAmount,
        currency,
        paymentMethod,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      rememberLanPayment({ supplierId: supplier.id, amount: paymentAmount(numericAmount, currency), currency });
      setStep('DONE');
      void attachBill(payment.id);
    } catch (error) {
      if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') {
        await onSessionInvalid();
      } else {
        setBanner({
          tone: 'danger',
          message:
            error instanceof HcApiError ? error.message : 'Could not record payment. Try again',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const recordAnother = () => {
    submissionKey.current = null;
    cloudBillGroup.current = undefined;
    setCloudId(null);
    setSupplier(null);
    setAmount('');
    setCurrency('USD');
    setPaymentMethod('CASH_USD');
    setNote('');
    setPages([]);
    setBillMessage(null);
    setBanner(null);
    setStep('PICK_SUPPLIER');
  };

  // Opened from a supplier (profile, long-press): start with that supplier.
  const { supplierId } = useLocalSearchParams<{ supplierId?: string }>();
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !supplierId || !suppliers) return;
    prefilled.current = true;
    const match = suppliers.find((row) => row.id === supplierId);
    if (match) {
      setSupplier(match);
      setStep('DETAILS');
    }
  }, [supplierId, suppliers]);
  const [picking, setPicking] = useState(false);
  const colors = useColors();
  const pickerOpen = picking || (step === 'PICK_SUPPLIER' && !(supplierId && !suppliers));

  if (step === 'DONE')
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 px-4 pb-10 pt-8" contentContainerStyle={PAGE}>
        <View className="items-center gap-2">
          {!cloudId ? (
            <View className="h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
              <Check size={32} color={colors['emerald-600']} />
            </View>
          ) : null}
          <Text className="text-center font-sans-bold text-xl">{cloudId ? 'Sent' : 'Payment recorded'}</Text>
          {supplier ? (
            <Text className="text-center text-sm text-muted-foreground" style={{ writingDirection: 'auto' }}>
              {`${formatMoney(String(numericAmount), currency)} · ${supplier.name}`}
            </Text>
          ) : null}
        </View>
        {cloudId ? <OutboxStatus id={cloudId} /> : null}
        {cloudId && pages.length > 0 ? (
          <PrimaryButton label="Save remaining bill photos" loading={submitting} onPress={() => void submit()} />
        ) : null}
        {billMessage ? (
          billMessage === 'Bill photo attached' ? (
            <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <Text className="text-sm text-emerald-700">{billMessage}</Text>
            </View>
          ) : (
            <InlineError message={billMessage} />
          )
        ) : null}
        <View className="flex-row gap-3">
          <PrimaryButton label="Another" icon={RotateCcw} variant="outline" disabled={Boolean(cloudId) && submitting} onPress={recordAnother} />
          <PrimaryButton label="Done" disabled={Boolean(cloudId) && submitting} onPress={onDone} />
        </View>
      </ScrollView>
    );

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
        {banner ? <InlineError message={banner.message} /> : null}
        <Pressable
          testID="supplier-picker"
          accessibilityRole="button"
          accessibilityLabel={supplier ? `Supplier ${supplier.name}, change` : 'Choose supplier'}
          onPress={() => setPicking(true)}
          className="min-h-16 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 active:bg-muted"
        >
          {supplier ? <Avatar name={supplier.name} /> : null}
          <View className="min-w-0 flex-1">
            <Text className="text-xs text-muted-foreground">Paying</Text>
            <Text numberOfLines={1} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
              {supplier?.name ?? 'Choose supplier'}
            </Text>
          </View>
          <ChevronDown size={20} color={colors['slate-500']} />
        </Pressable>

        {supplier ? (
          <>
            <FormBlock title="Amount">
              <View className="flex-row items-center gap-3 rounded-2xl bg-muted px-4">
                <Text className="font-sans-bold text-3xl text-muted-foreground">{currency === 'USD' ? '$' : 'LBP'}</Text>
                <TextInput
                  maxFontSizeMultiplier={FONT_SCALE_CAP}
                  testID="supplier-payment-amount"
                  accessibilityLabel={`Payment amount in ${currency}`}
                  value={amount}
                  onChangeText={setAmount}
                  keyboardType="decimal-pad"
                  placeholder={currency === 'USD' ? '0.00' : '0'}
                  placeholderTextColor={colors['slate-400']}
                  className="h-16 min-w-0 flex-1 font-sans-bold text-3xl text-foreground"
                  style={{ fontVariant: ['tabular-nums'] }}
                />
              </View>
              <View className="flex-row gap-2">
                {(['USD', 'LBP'] as Currency[]).map((value) => (
                  <ChoiceChip key={value} label={value} selected={currency === value} onPress={() => chooseCurrency(value)} />
                ))}
              </View>
            </FormBlock>

            <FormBlock title="Paid by">
              <View className="flex-row flex-wrap gap-2">
                {methods.map((method) => (
                  <ChoiceChip key={method.value} label={method.label} selected={paymentMethod === method.value} onPress={() => chooseMethod(method.value)} />
                ))}
              </View>
              <AppInput label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
            </FormBlock>

            <FormBlock title="Bill photo" hint="Optional">
              {pages.length ? (
                <View className="flex-row flex-wrap gap-2">
                  {pages.map((uri, index) => (
                    <Pressable
                      key={uri}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove bill page ${index + 1}`}
                      onPress={() => setPages((items) => items.filter((item) => item !== uri))}
                      className="items-center gap-1"
                    >
                      <Image source={{ uri }} style={{ width: 88, height: 116, borderRadius: 12 }} />
                      <Text className="text-[11px] text-muted-foreground">{`Page ${index + 1} · remove`}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View className="flex-row gap-3">
                <PrimaryButton label={pages.length ? 'Add page' : 'Take photo'} icon={Camera} variant="outline" onPress={() => void addPage('camera')} />
                <PrimaryButton label="Gallery" icon={ImageIcon} variant="outline" onPress={() => void addPage('gallery')} />
              </View>
            </FormBlock>
          </>
        ) : null}
      </ScrollView>

      {supplier ? (
        <DockedBar>
          <PrimaryButton testID="supplier-payment-review" label="Review" icon={ClipboardCheck} onPress={review} />
        </DockedBar>
      ) : null}

      <BottomSheet visible={pickerOpen} onClose={() => (supplier ? setPicking(false) : onDone())} title="Choose supplier">
        <View className="gap-3">
          <View className="h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              accessibilityLabel="Search suppliers"
              value={filter}
              onChangeText={setFilter}
              placeholder="Name or phone"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
          {!suppliers ? (
            <RowGroup>
              <EntityRowSkeleton count={3} />
            </RowGroup>
          ) : filteredSuppliers.length === 0 ? (
            <Text className="py-6 text-center text-sm text-muted-foreground">No suppliers found</Text>
          ) : (
            <View className="overflow-hidden rounded-2xl border border-border">
              {filteredSuppliers.map((row, index) => (
                <View key={row.id} className={index ? 'border-t border-border' : undefined}>
                  <EntityRow
                    testID={`pick-supplier-${row.id}`}
                    name={row.name}
                    meta={row.phone ?? 'Supplier'}
                    onPress={() => {
                      setSupplier(row);
                      setBanner(null);
                      setStep('DETAILS');
                      setPicking(false);
                    }}
                  />
                </View>
              ))}
            </View>
          )}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={step === 'REVIEW' && Boolean(supplier)}
        onClose={() => setStep('DETAILS')}
        title="Check the payment"
        footer={
          <>
            <PrimaryButton label="Edit" variant="outline" onPress={() => setStep('DETAILS')} />
            <PrimaryButton testID="supplier-payment-confirm" label="Confirm" tone="success" loading={submitting} onPress={() => void submit()} />
          </>
        }
      >
        <View className="gap-3">
          {banner ? <InlineError message={banner.message} /> : null}
          <View className="items-center gap-0.5 rounded-2xl bg-muted py-4">
            <Text className="text-xs text-muted-foreground">{`Amount (${currency})`}</Text>
            <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
              {validAmount ? formatMoney(String(numericAmount), currency) : amount}
            </Text>
          </View>
          <InfoRows
            rows={[
              ['Supplier', supplier?.name],
              ['Method', selectedMethod.label],
              ['Date', displayDate(localDate())],
              ['Note', note.trim() || null],
              ['Bill photo', pages.length ? `${pages.length} page${pages.length === 1 ? '' : 's'}` : null],
            ]}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

const PAGE = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;
