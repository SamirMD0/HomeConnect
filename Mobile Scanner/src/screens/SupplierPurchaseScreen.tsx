import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';
import { Check, ChevronDown, ClipboardCheck, Plus, RotateCcw, Search } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { HcApiError } from '../api/hc-client';
import { clientFrom } from '../api/products-api';
import {
  BackendTooOldError,
  checkSupplierReceipt,
  CreateSupplierPurchaseInput,
  PurchaseCurrency,
  RecordedSupplierPurchase,
  recordSupplierPurchase,
} from '../api/supplier-purchases-api';
import { listSuppliers, SupplierSummary } from '../api/suppliers-api';
import { cloudMode } from '../offline/cloud-mode';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { ConnectionSettings } from '../types/scanner.types';
import type { InvoiceFromBill } from '../navigation/FeatureScreen';
import { BillPreview } from '../suppliers/BillPreview';
import { linkAfterPurchase } from '../suppliers/bills-inbox';
import { PurchaseLineEditor } from './PurchaseLineEditor';
import { useLookup } from '../lookup/useLookup';
import { placeBlocked, useProductPlaces } from '../stock/places';
import { CheckRow } from './CheckRow';
import { DateField } from '../kit/DateField';
import {
  buildDescription,
  issueForInvoice,
  lineSubtotal,
  moneyMinorUnits,
  moneyText,
  newKey,
  newPurchaseLine,
  PurchaseLineDraft,
  toApiLine,
  today,
} from './supplier-purchase-form';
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

interface SupplierPurchaseScreenProps {
  connection: ConnectionSettings;
  token: string;
  onDone: () => void;
  onSessionInvalid: () => Promise<void>;
  /** "Create purchase from bill": pin the photo, preselect its supplier, link it after saving. */
  fromBill?: InvoiceFromBill;
}

type Step = 'SUPPLIER' | 'DETAILS' | 'REVIEW' | 'DONE';
type Banner = { tone: 'danger' | 'warning'; message: string };

export function SupplierPurchaseScreen({
  connection,
  token,
  onDone,
  onSessionInvalid,
  fromBill,
}: SupplierPurchaseScreenProps) {
  const client = useMemo(() => clientFrom(connection, token), [connection, token]);
  const [step, setStep] = useState<Step>('SUPPLIER');
  const [suppliers, setSuppliers] = useState<SupplierSummary[] | null>(null);
  const [supplierRetry, setSupplierRetry] = useState(0);
  const [supplierFilter, setSupplierFilter] = useState('');
  const [supplier, setSupplier] = useState<SupplierSummary | null>(null);
  const [receiptNumber, setReceiptNumber] = useState('');
  const [transactionDate, setTransactionDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [currency, setCurrency] = useState<PurchaseCurrency>('USD');
  const [receiveStock, setReceiveStock] = useState(true);
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [billedTotal, setBilledTotal] = useState('');
  const [lines, setLines] = useState<PurchaseLineDraft[]>(() => [newPurchaseLine(newKey())]);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [duplicateReceipt, setDuplicateReceipt] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [created, setCreated] = useState<RecordedSupplierPurchase | null>(null);
  const [billResult, setBillResult] = useState<{ linked: boolean; message: string } | null>(null);
  /** Over the cloud: the queued action, shown until the PC answers. */
  const [queued, setQueued] = useState<string | null>(null);
  const idempotencyKey = useRef(newKey());

  useEffect(() => {
    let active = true;
    void listSuppliers(client)
      .then((rows) => {
        if (!active) return;
        setSuppliers(rows);
        const billSupplier = fromBill && rows.find((row) => row.id === fromBill.supplierId);
        if (billSupplier) {
          setSupplier((current) => current ?? billSupplier);
          setStep((current) => (current === 'SUPPLIER' ? 'DETAILS' : current));
        }
      })
      .catch(async (error: unknown) => {
        if (!active) return;
        if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') await onSessionInvalid();
        else setBanner({ tone: 'danger', message: 'Could not load suppliers' });
      });
    return () => {
      active = false;
    };
  }, [client, onSessionInvalid, supplierRetry, fromBill]);

  const filteredSuppliers = useMemo(() => {
    const query = supplierFilter.trim().toLocaleLowerCase();
    return (suppliers ?? []).filter(
      (item) => item.name.toLocaleLowerCase().includes(query) || item.phone?.includes(query)
    );
  }, [supplierFilter, suppliers]);
  const branchId = useLookup().scope.branchId;
  const placesOf = useProductPlaces(receiveStock
    ? lines.flatMap((line) => (line.kind === 'EXISTING_PRODUCT' && line.product ? [{ productId: line.product.id, branchId }] : []))
    : []);
  // Goods received into a branch need their place known before the invoice is saved.
  const placeUnknown = receiveStock && lines.some((line) => line.kind === 'EXISTING_PRODUCT' && line.product
    && placeBlocked(placesOf(line.product.id, branchId), line.warehouseId));
  const quotedSubtotal = lines.reduce((sum, line) => sum + (lineSubtotal(line, currency) ?? 0), 0);
  const generatedDescription = buildDescription(lines, receiptNumber);
  const effectiveDescription = description.trim() || generatedDescription;

  const updateLine = (updated: PurchaseLineDraft) =>
    setLines((current) => current.map((line) => (line.key === updated.key ? updated : line)));
  const removeLine = (key: string) =>
    setLines((current) => current.filter((line) => line.key !== key));
  const chooseCurrency = (next: PurchaseCurrency) => {
    if (next === currency) return;
    setCurrency(next);
    setBilledTotal('');
    setLines((current) =>
      current.map((line) => ({
        ...line,
        unitPrice: '',
        amount: '',
        product:
          line.product && (line.product.priceCurrency ?? 'USD') === next ? line.product : null,
      }))
    );
    setBanner({
      tone: 'warning',
      message: 'Re-enter prices and invoice total in the new currency',
    });
  };

  const review = async () => {
    const issue = issueForInvoice(
      lines,
      currency,
      receiveStock,
      transactionDate,
      dueDate,
      billedTotal
    );
    if (issue) {
      setBanner({ tone: 'warning', message: issue });
      return;
    }
    if (effectiveDescription.length < 3) {
      setBanner({ tone: 'warning', message: 'Enter a purchase description' });
      return;
    }
    if (placeUnknown) {
      setBanner({ tone: 'warning', message: 'Check the place of each product line' });
      return;
    }
    if (!supplier) return;
    setReviewing(true);
    setBanner(null);
    setDuplicateConfirmed(false);
    try {
      const check = receiptNumber.trim() && !cloudMode()
        ? await checkSupplierReceipt(client, supplier.id, receiptNumber.trim())
        : { duplicate: false };
      setDuplicateReceipt(check.duplicate);
      setStep('REVIEW');
    } catch (error) {
      if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') await onSessionInvalid();
      else if (error instanceof BackendTooOldError) {
        // Hard-stop before Review: an older shop PC cannot tell us whether
        // this invoice number is already recorded, and we must not post a
        // duplicate on their behalf.
        setBanner({
          tone: 'danger',
          message:
            'Shop PC is older than this app. Ask the admin to update HomeConnect on the PC, then try again',
        });
      } else
        setBanner({
          tone: 'danger',
          message: error instanceof HcApiError ? error.message : 'Could not check invoice number',
        });
    } finally {
      setReviewing(false);
    }
  };

  const submit = async () => {
    if (!supplier || submitting || placeUnknown || (duplicateReceipt && !duplicateConfirmed)) return;
    const issue = issueForInvoice(
      lines,
      currency,
      receiveStock,
      transactionDate,
      dueDate,
      billedTotal
    );
    if (issue) {
      setBanner({ tone: 'warning', message: issue });
      setStep('DETAILS');
      return;
    }
    const body: CreateSupplierPurchaseInput = {
      supplierId: supplier.id,
      idempotencyKey: idempotencyKey.current,
      receiptNumber: receiptNumber.trim() || undefined,
      transactionDate,
      dueDate: dueDate || undefined,
      currency,
      description: effectiveDescription,
      reference: reference.trim() || undefined,
      notes: notes.trim() || undefined,
      receiveStock,
      amountOverride: moneyText(moneyMinorUnits(billedTotal, currency)!, currency),
      amountOverrideReason: 'Supplier invoice total confirmed on mobile',
      lines: lines.map((line) => toApiLine(line, currency, receiveStock)),
    };
    setSubmitting(true);
    setBanner(null);
    try {
      if (cloudMode()) {
        // The saved idempotency key is the PC's repeat protection; a bill is attached on the PC.
        const action = await enqueueCloudAction({
          type: 'supplier_purchase.create',
          submissionKey: body.idempotencyKey,
          payload: { ...body, ...(fromBill && fromBill.supplierId === supplier.id ? { billId: fromBill.billId } : {}) },
          summary: `Purchase · ${supplier.name} · ${currency} ${billedTotal}`,
        });
        setQueued(action.id);
        setStep('DONE');
        return;
      }
      const purchase = await recordSupplierPurchase(client, body);
      setCreated(purchase);
      if (fromBill)
        setBillResult(
          purchase.supplierId === fromBill.supplierId
            ? await linkAfterPurchase(
                client,
                { id: fromBill.billId, branchId: fromBill.billBranchId },
                purchase
              )
            : {
                linked: false,
                message:
                  'This purchase is for a different supplier than the bill, so the bill stays in the bills inbox.',
              }
        );
      setStep('DONE');
    } catch (error) {
      if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') await onSessionInvalid();
      else
        setBanner({
          tone: 'danger',
          message: error instanceof HcApiError ? error.message : 'Could not record invoice',
        });
    } finally {
      setSubmitting(false);
    }
  };

  const recordAnother = () => {
    idempotencyKey.current = newKey();
    setReceiptNumber('');
    setTransactionDate(today());
    setDueDate('');
    setCurrency('USD');
    setReceiveStock(true);
    setDescription('');
    setReference('');
    setNotes('');
    setBilledTotal('');
    setLines([newPurchaseLine(newKey())]);
    setBanner(null);
    setCreated(null);
    setBillResult(null);
    setDuplicateReceipt(false);
    setDuplicateConfirmed(false);
    setStep('DETAILS');
  };

  const colors = useColors();
  const [more, setMore] = useState(false);
  const billed = moneyMinorUnits(billedTotal, currency);
  const billedDisplay = billed === null ? null : formatMoney(moneyText(billed, currency), currency);

  if (step === 'DONE')
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 px-4 pb-10 pt-8" contentContainerStyle={PAGE}>
        <View className="items-center gap-2">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
            <Check size={32} color={colors['emerald-600']} />
          </View>
          <Text className="text-center font-sans-bold text-xl">{queued ? 'Purchase saved' : 'Purchase recorded'}</Text>
          {created ? (
            <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
              {formatMoney(created.amount, created.currency)}
            </Text>
          ) : null}
          {queued && receiptNumber.trim() ? (
            <Text className="text-center text-sm text-muted-foreground">{`The shop PC checks invoice ${receiptNumber.trim()} for duplicates`}</Text>
          ) : null}
          {created ? <Text className="text-center text-sm text-muted-foreground">Use Pay supplier to record money paid</Text> : null}
        </View>
        {queued ? <OutboxStatus id={queued} /> : null}
        {billResult ? (
          billResult.linked ? (
            <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <Text className="text-sm text-emerald-700">{billResult.message}</Text>
            </View>
          ) : (
            <InlineError message={billResult.message} />
          )
        ) : created?.supplierReceivingId ? (
          <Text className="text-center text-xs text-muted-foreground">Attach a bill photo from Bill photo or the Bills inbox</Text>
        ) : null}
        <View className="flex-row gap-3">
          {!fromBill ? (
            <PrimaryButton
              label="Another"
              icon={RotateCcw}
              variant="outline"
              onPress={() => {
                setQueued(null);
                recordAnother();
              }}
            />
          ) : null}
          <PrimaryButton label="Done" onPress={onDone} />
        </View>
      </ScrollView>
    );

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
        {fromBill ? (
          <FormBlock title="Bill photo">
            <BillPreview bill={{ id: fromBill.billId, branchId: fromBill.billBranchId }} compact />
          </FormBlock>
        ) : null}
        {banner && step !== 'SUPPLIER' ? <InlineError message={banner.message} /> : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={supplier ? `Supplier ${supplier.name}, change` : 'Choose supplier'}
          onPress={() => {
            setSupplier(null);
            setStep('SUPPLIER');
          }}
          className="min-h-16 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 active:bg-muted"
        >
          {supplier ? <Avatar name={supplier.name} /> : null}
          <View className="min-w-0 flex-1">
            <Text className="text-xs text-muted-foreground">Supplier</Text>
            <Text numberOfLines={1} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
              {supplier?.name ?? 'Choose supplier'}
            </Text>
          </View>
          <ChevronDown size={20} color={colors['slate-500']} />
        </Pressable>

        {supplier ? (
          <>
            <FormBlock title="Invoice">
              <AppInput label="Receipt / invoice no." value={receiptNumber} onChangeText={setReceiptNumber} maxLength={200} />
              <View className="flex-row flex-wrap gap-2">
                <DateField testID="invoice-date" label="Date" value={transactionDate} onChange={setTransactionDate} />
                <DateField testID="invoice-due" label="Due" value={dueDate} onChange={setDueDate} optional quick="future" />
              </View>
              <View className="flex-row gap-2">
                {(['USD', 'LBP'] as PurchaseCurrency[]).map((value) => (
                  <ChoiceChip key={value} label={value} selected={currency === value} onPress={() => chooseCurrency(value)} />
                ))}
              </View>
              <CheckRow checked={receiveStock} label="Receive stock now" hint="Product lines only" onPress={() => setReceiveStock((value) => !value)} />
            </FormBlock>

            <FormBlock title={`Lines · ${lines.length}`}>
              {lines.map((line, index) => (
                <PurchaseLineEditor
                  key={line.key}
                  line={line}
                  index={index}
                  currency={currency}
                  receiveStock={receiveStock}
                  places={receiveStock && line.product ? placesOf(line.product.id, branchId) : null}
                  usedProductIds={
                    new Set(
                      lines
                        .filter((other) => other.key !== line.key)
                        .map((other) => other.product?.id)
                        .filter((id): id is string => Boolean(id))
                    )
                  }
                  client={client}
                  onSessionInvalid={onSessionInvalid}
                  onChange={updateLine}
                  onRemove={() => removeLine(line.key)}
                  canRemove={lines.length > 1}
                />
              ))}
              <View className="flex-row">
                <PrimaryButton
                  label="Add line"
                  icon={Plus}
                  variant="outline"
                  disabled={lines.length >= 100}
                  onPress={() => setLines((current) => [...current, newPurchaseLine(newKey())])}
                />
              </View>
              <Text className="text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                {`Line amounts entered: ${formatMoney(moneyText(quotedSubtotal, currency), currency)} · VAT may change it`}
              </Text>
            </FormBlock>

            <FormBlock title="Total on the supplier invoice">
              <View className="flex-row items-center gap-3 rounded-2xl bg-muted px-4">
                <Text className="font-sans-bold text-3xl text-muted-foreground">{currency === 'USD' ? '$' : 'LBP'}</Text>
                <TextInput
                  maxFontSizeMultiplier={FONT_SCALE_CAP}
                  testID="invoice-total"
                  accessibilityLabel={`Invoice total in ${currency}`}
                  value={billedTotal}
                  onChangeText={setBilledTotal}
                  keyboardType="decimal-pad"
                  placeholder={currency === 'USD' ? '0.00' : '0'}
                  placeholderTextColor={colors['slate-400']}
                  className="h-16 min-w-0 flex-1 font-sans-bold text-3xl text-foreground"
                  style={{ fontVariant: ['tabular-nums'] }}
                />
              </View>
            </FormBlock>

            {more || description || reference || notes ? (
              <FormBlock title="Details">
                <AppInput label="Description (optional)" value={description} onChangeText={setDescription} multiline maxLength={500} hint={`Suggested: ${generatedDescription || '—'}`} />
                <AppInput label="Reference (optional)" value={reference} onChangeText={setReference} maxLength={200} />
                <AppInput label="Notes (optional)" value={notes} onChangeText={setNotes} multiline maxLength={2000} />
              </FormBlock>
            ) : (
              <Pressable accessibilityRole="button" onPress={() => setMore(true)} className="h-11 justify-center">
                <Text className="font-sans-semibold text-sm text-primary">Add description, reference or notes</Text>
              </Pressable>
            )}
          </>
        ) : null}
      </ScrollView>

      {supplier ? (
        <DockedBar>
          <PrimaryButton testID="invoice-review" label="Review" icon={ClipboardCheck} loading={reviewing} onPress={() => void review()} />
        </DockedBar>
      ) : null}

      <BottomSheet visible={step === 'SUPPLIER'} onClose={() => (supplier ? setStep('DETAILS') : onDone())} title="Choose supplier">
        <View className="gap-3">
          {banner ? <InlineError message={banner.message} onRetry={!suppliers ? () => { setBanner(null); setSupplierRetry((value) => value + 1); } : undefined} /> : null}
          <View className="h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              accessibilityLabel="Search suppliers"
              value={supplierFilter}
              onChangeText={setSupplierFilter}
              placeholder="Name or phone"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
          {!suppliers && !banner ? (
            <RowGroup>
              <EntityRowSkeleton count={3} />
            </RowGroup>
          ) : null}
          {suppliers?.length === 0 ? <Text className="py-6 text-center text-sm text-muted-foreground">No suppliers found</Text> : null}
          {filteredSuppliers.length ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              {filteredSuppliers.map((item, index) => (
                <View key={item.id} className={index ? 'border-t border-border' : undefined}>
                  <EntityRow
                    name={item.name}
                    meta={item.phone ?? 'Supplier'}
                    onPress={() => {
                      setSupplier(item);
                      setBanner(null);
                      setStep('DETAILS');
                    }}
                  />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={step === 'REVIEW' && Boolean(supplier)}
        onClose={() => {
          setBanner(null);
          setStep('DETAILS');
        }}
        title="Check the invoice"
        footer={
          <>
            <PrimaryButton
              label="Edit"
              variant="outline"
              onPress={() => {
                setBanner(null);
                setStep('DETAILS');
              }}
            />
            <PrimaryButton
              testID="invoice-confirm"
              label="Record"
              tone="success"
              loading={submitting}
              disabled={duplicateReceipt && !duplicateConfirmed}
              onPress={() => void submit()}
            />
          </>
        }
      >
        <View className="gap-3">
          {banner ? <InlineError message={banner.message} /> : null}
          <View className="items-center gap-0.5 rounded-2xl bg-muted py-4">
            <Text className="text-xs text-muted-foreground">{`Posted total (${currency})`}</Text>
            <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
              {billedDisplay ?? `${currency} ${billedTotal}`}
            </Text>
            <Text className="text-xs text-muted-foreground">No payment is recorded here</Text>
          </View>
          <InfoRows
            rows={[
              ['Supplier', supplier?.name],
              ['Invoice', receiptNumber.trim() || '—'],
              ['Date', displayDate(transactionDate)],
              ['Due', dueDate ? displayDate(dueDate) : 'No due date'],
              ['Stock', receiveStock ? 'Receive now' : 'Do not receive'],
            ]}
          />
          <View className="overflow-hidden rounded-2xl border border-border bg-card">
            {lines.map((line, index) => (
              <View key={line.key} className={index ? 'gap-0.5 border-t border-border px-4 py-3' : 'gap-0.5 px-4 py-3'}>
                <View className="flex-row items-start gap-3">
                  <Text numberOfLines={2} className="min-w-0 flex-1 font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {line.kind === 'MANUAL' ? line.description : `${line.product?.name} × ${line.quantity}`}
                  </Text>
                  <Text className="font-sans-semibold text-sm" style={{ fontVariant: ['tabular-nums'] }}>
                    {formatMoney(moneyText(lineSubtotal(line, currency) ?? 0, currency), currency)}
                  </Text>
                </View>
                <Text className="text-xs text-muted-foreground">{line.priceIncludesVat ? 'VAT included' : 'VAT added'}</Text>
              </View>
            ))}
          </View>
          {duplicateReceipt ? (
            <>
              <View className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2">
                <Text className="text-sm text-amber-800">This invoice number already exists for this supplier. Check before recording.</Text>
              </View>
              <CheckRow checked={duplicateConfirmed} label="I checked the existing invoice" onPress={() => setDuplicateConfirmed((value) => !value)} />
            </>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}

const PAGE = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;
