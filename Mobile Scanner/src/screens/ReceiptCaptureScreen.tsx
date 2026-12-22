import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Image, Modal, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera, Check, ChevronDown, FileText, Image as ImageIcon, Search, Trash2, Upload, X } from 'lucide-react-native';
import { HcApiError } from '../api/hc-client';
import { clientFrom } from '../api/products-api';
import {
  listSupplierPurchases,
  listSuppliers,
  SupplierPurchaseSummary,
  SupplierSummary,
} from '../api/suppliers-api';
import { selectedBranchHeaders } from '../branches/branch-selection';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { receiptQueue, uploadFailureMessage } from '../services/receipt-queue';
import { prepareReceiptPhoto } from '../services/receipt-photo';
import { ConnectionSettings } from '../types/scanner.types';
import { randomUUID } from 'expo-crypto';
import { cloudMode } from '../offline/cloud-mode';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { supplierBillAction } from '../offline/action-payloads';
import {
  Avatar,
  BottomSheet,
  DockedBar,
  EntityRow,
  EntityRowSkeleton,
  InlineError,
  PrimaryButton,
  RowGroup,
  displayDate,
} from '../kit';

interface Props {
  connection: ConnectionSettings;
  token: string;
  onDone: () => void;
  onSessionInvalid: () => Promise<void>;
}
export function ReceiptCaptureScreen({ connection, token, onDone, onSessionInvalid }: Props) {
  const client = useMemo(() => clientFrom(connection, token), [connection, token]);
  const [step, setStep] = useState<'supplier' | 'purchase' | 'pages' | 'done'>('supplier');
  const [suppliers, setSuppliers] = useState<SupplierSummary[]>([]);
  const [supplier, setSupplier] = useState<SupplierSummary | null>(null);
  const [purchases, setPurchases] = useState<SupplierPurchaseSummary[]>([]);
  const [purchase, setPurchase] = useState<SupplierPurchaseSummary | null>(null);
  const [filter, setFilter] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [ready, setReady] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const action = useRef(false);
  const captureKey = useRef<string | null>(null);
  const groupId = useRef<string | undefined>(undefined);
  const [cloudIds, setCloudIds] = useState<string[]>([]);
  async function failure(error: unknown) {
    setMessage(error instanceof Error ? error.message : 'Could not finish this action.');
    if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED') await onSessionInvalid();
  }
  useEffect(() => {
    let active = true;
    void listSuppliers(client)
      .then((rows) => {
        if (active) setSuppliers(rows);
      })
      .catch((error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [client]);
  useEffect(() => {
    if (!supplier || cloudMode()) return;
    let active = true;
    setBusy(true);
    void listSupplierPurchases(client, supplier.id)
      .then((rows) => {
        if (active) setPurchases(rows);
      })
      .catch((error) => {
        if (active) setMessage(error.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [client, supplier]);
  const run = async (work: () => Promise<void>) => {
    if (action.current) return;
    action.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      await failure(error);
    } finally {
      action.current = false;
      setBusy(false);
    }
  };
  const take = () =>
    run(async () => {
      const photo = await cameraRef.current?.takePictureAsync({ skipProcessing: false });
      if (!photo) throw new Error('Camera did not return a photo. Please try again.');
      const uri = await prepareReceiptPhoto(photo);
      setPages((items) => [...items, uri]);
      setCamera(false);
    });
  const gallery = () =>
    run(async () => {
      const access = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!access.granted)
        throw new Error('Allow photo access to choose bill pages from the gallery.');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 1,
      });
      if (result.canceled) return;
      const added: string[] = [];
      for (const photo of result.assets) added.push(await prepareReceiptPhoto(photo));
      setPages((items) => [...items, ...added]);
    });
  const upload = () =>
    run(async () => {
      if (!supplier || !pages.length) return;
      if (cloudMode()) {
        captureKey.current ??= randomUUID();
        for (const uri of pages) {
          const entry = await enqueueCloudAction({
            type: 'supplier_bill.upload',
            submissionKey: `${captureKey.current}:${uri}`,
            payload: supplierBillAction(supplier.id, note, groupId.current),
            summary: `Bill photo · ${supplier.name}`,
            photo: { uri, mime: 'image/jpeg' },
          });
          groupId.current ??= entry.id;
          setCloudIds((ids) => [...ids, entry.id]);
          setPages((items) => items.filter((page) => page !== uri));
        }
        setMessage('Sent');
        setStep('done');
        return;
      }
      const queue = receiptQueue();
      const ids: string[] = [];
      // Every page of this capture is one bill: later pages name the first.
      let groupLeadId: string | undefined;
      // Remove each saved page from this draft immediately, so retrying a local
      // save failure cannot enqueue the already durable pages twice.
      for (const uri of pages) {
        const entry = await queue.enqueue({
          supplierId: supplier.id,
          supplierPurchaseId: purchase?.supplierReceivingId ?? null,
          // A purchase that received no stock links to its ledger entry (PC 2.3.0+).
          ...(purchase && !purchase.supplierReceivingId
            ? { supplierTransactionId: purchase.id }
            : {}),
          ...(groupLeadId ? { groupLeadId } : {}),
          supplierPurchaseLabel: `${supplier.name} · ${purchase?.referenceNumber ?? 'No purchase yet'}`,
          branchId: selectedBranchHeaders()['X-Branch-Scope'],
          serverUrl: client.baseUrl,
          note,
          sourceUri: uri,
          mime: 'image/jpeg',
        });
        ids.push(entry.id);
        groupLeadId ??= entry.id;
        setPages((items) => items.filter((page) => page !== uri));
      }
      await queue.flush(client);
      // A foreground flush may have started before these pages were enqueued.
      // Only drain pages that have never been attempted, leaving real failures
      // for the next sync or explicit Retry action.
      for (const entry of await queue.listPending()) {
        if (ids.includes(entry.id) && entry.status === 'pending')
          await queue.flush(client, undefined, entry.id);
      }
      const remaining = (await queue.listPending()).filter((entry) => ids.includes(entry.id));
      setMessage(
        remaining.length
          ? remaining.map(uploadFailureMessage).join(' ')
          : `Saved 1 bill with ${ids.length} page${ids.length === 1 ? '' : 's'}.`
      );
      setStep('done');
    });
  // Opened from a supplier (profile, long-press): start with that supplier.
  const { supplierId } = useLocalSearchParams<{ supplierId?: string }>();
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !supplierId || !suppliers.length) return;
    prefilled.current = true;
    const match = suppliers.find((row) => row.id === supplierId);
    if (match) {
      setSupplier(match);
      setStep(cloudMode() ? 'pages' : 'purchase');
    }
  }, [supplierId, suppliers]);
  const colors = useColors();
  // The page just taken, shown big before the next one.
  const [preview, setPreview] = useState<string | null>(null);
  const lastCount = useRef(0);
  useEffect(() => {
    if (pages.length > lastCount.current && !camera) setPreview(pages[pages.length - 1] ?? null);
    lastCount.current = pages.length;
  }, [pages, camera]);
  const openCamera = () =>
    void run(async () => {
      if (!permission?.granted && !(await requestPermission()).granted) throw new Error('Allow camera access, or choose from gallery.');
      setReady(false);
      setPreview(null);
      setCamera(true);
    });
  const purchaseLabel = purchase ? `Ref # ${purchase.referenceNumber ?? purchase.id.slice(0, 8)}` : 'No purchase yet';
  const term = filter.toLowerCase();
  const waitingForPrefill = Boolean(supplierId) && !suppliers.length && !message;

  if (step === 'done')
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 px-4 pb-10 pt-8" contentContainerStyle={PAGE}>
        <View className="items-center gap-2">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
            <Check size={32} color={colors['emerald-600']} />
          </View>
          <Text className="text-center font-sans-bold text-xl">{cloudIds.length ? 'Saved' : 'Bill saved'}</Text>
          {message ? <Text className="text-center text-sm text-muted-foreground">{message}</Text> : null}
        </View>
        {cloudIds.map((id) => (
          <OutboxStatus key={id} id={id} />
        ))}
        <PrimaryButton label="Done" onPress={onDone} />
      </ScrollView>
    );

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={PAGE}>
        {message ? <InlineError message={message} /> : null}
        <View className="overflow-hidden rounded-2xl border border-border bg-card">
          <PickRow
            testID="bill-supplier"
            label="Supplier"
            value={supplier?.name ?? 'Choose supplier'}
            avatar={supplier?.name}
            disabled={busy}
            onPress={() => setStep('supplier')}
          />
          {!cloudMode() && supplier ? (
            <View className="border-t border-border">
              <PickRow label="Purchase" value={purchaseLabel} disabled={busy} onPress={() => setStep('purchase')} />
            </View>
          ) : null}
        </View>

        {supplier ? (
          <>
            {pages.length ? (
              <View className="gap-2">
                <Text className="font-sans-semibold text-sm text-muted-foreground">{`${pages.length} page${pages.length === 1 ? '' : 's'}`}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {pages.map((uri, index) => (
                    <Pressable
                      key={uri}
                      accessibilityRole="button"
                      accessibilityLabel={`Bill page ${index + 1}, open`}
                      onPress={() => setPreview(uri)}
                      className="overflow-hidden rounded-2xl border border-border bg-card"
                    >
                      <Image source={{ uri }} style={{ width: 96, height: 128 }} resizeMode="cover" />
                      <Text className="px-2 py-1 text-[11px] text-muted-foreground">{`Page ${index + 1}`}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              <Pressable
                testID="bill-take-photo"
                accessibilityRole="button"
                onPress={openCamera}
                disabled={busy}
                className="h-44 items-center justify-center gap-2 rounded-3xl bg-slate-900 active:opacity-90"
              >
                <Camera size={32} color="#FFFFFF" />
                <Text className="font-sans-bold text-base" style={{ color: '#FFFFFF' }}>
                  Photograph the bill
                </Text>
              </Pressable>
            )}
            <View className="flex-row gap-3">
              {pages.length ? <PrimaryButton label="Add page" icon={Camera} variant="outline" disabled={busy} onPress={openCamera} /> : null}
              <PrimaryButton label="Gallery" icon={ImageIcon} variant="outline" disabled={busy} onPress={() => void gallery()} />
            </View>
            <AppInput label="Note (optional)" value={note} onChangeText={setNote} maxLength={2000} multiline editable={!busy} />
          </>
        ) : null}
      </ScrollView>

      {supplier && pages.length ? (
        <DockedBar>
          <PrimaryButton
            testID="bill-upload"
            label={`Save ${pages.length} page${pages.length === 1 ? '' : 's'}`}
            icon={Upload}
            loading={busy}
            onPress={() => void upload()}
          />
        </DockedBar>
      ) : null}

      <BottomSheet visible={step === 'supplier' && !waitingForPrefill} onClose={() => (supplier ? setStep(cloudMode() ? 'pages' : 'purchase') : onDone())} title="Choose supplier">
        <View className="gap-3">
          <View className="h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              accessibilityLabel="Search suppliers"
              value={filter}
              onChangeText={setFilter}
              placeholder="Supplier name or phone"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
          {!suppliers.length ? (
            <RowGroup>
              <EntityRowSkeleton count={3} />
            </RowGroup>
          ) : (
            <View className="overflow-hidden rounded-2xl border border-border">
              {suppliers
                .filter((item) => `${item.name} ${item.phone}`.toLowerCase().includes(term))
                .map((item, index) => (
                  <View key={item.id} className={index ? 'border-t border-border' : undefined}>
                    <EntityRow
                      name={item.name}
                      meta={item.phone ?? 'Supplier'}
                      onPress={() => {
                        setSupplier(item);
                        setStep(cloudMode() ? 'pages' : 'purchase');
                        setMessage(null);
                      }}
                    />
                  </View>
                ))}
            </View>
          )}
        </View>
      </BottomSheet>

      <BottomSheet visible={step === 'purchase'} onClose={() => setStep('pages')} title="Which purchase?">
        <View className="gap-3">
          <Text className="text-[13px] text-muted-foreground">Optional · you can link it later</Text>
          <View className="overflow-hidden rounded-2xl border border-border">
            <EntityRow
              icon={FileText}
              name="No purchase yet"
              meta="Link it later in the Bills inbox"
              onPress={() => {
                setPurchase(null);
                setStep('pages');
              }}
            />
            {busy && !purchases.length ? <EntityRowSkeleton count={2} /> : null}
            {purchases.map((item) => (
              <View key={item.id} className="border-t border-border">
                <EntityRow
                  icon={FileText}
                  name={`Ref # ${item.referenceNumber ?? item.id.slice(0, 8)}`}
                  meta={[displayDate(item.receivedOn), item.supplierReceivingId ? null : 'No stock · PC 2.3.0+'].filter(Boolean).join(' · ')}
                  onPress={() => {
                    setPurchase(item);
                    setStep('pages');
                  }}
                />
              </View>
            ))}
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={Boolean(preview) && !camera}
        onClose={() => setPreview(null)}
        title={preview ? `Page ${pages.indexOf(preview) + 1}` : 'Page'}
        footer={
          <>
            <PrimaryButton
              label="Remove"
              icon={Trash2}
              variant="outline"
              disabled={busy}
              onPress={() => {
                setPages((items) => items.filter((item) => item !== preview));
                setPreview(null);
              }}
            />
            <PrimaryButton label="Keep" icon={Check} onPress={() => setPreview(null)} />
          </>
        }
      >
        {preview ? <Image accessibilityLabel="Bill page preview" source={{ uri: preview }} style={{ width: '100%', height: 420, borderRadius: 16 }} resizeMode="contain" /> : null}
      </BottomSheet>

      <Modal visible={camera} animationType="slide" onRequestClose={() => (!busy ? setCamera(false) : undefined)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: '#000000' }}>
          <CameraView
            ref={cameraRef}
            style={{ flex: 1, minHeight: 200 }}
            facing="back"
            onCameraReady={() => setReady(true)}
            onMountError={({ message: error }) => {
              setMessage(error);
              setCamera(false);
            }}
          />
          <View className="flex-row items-center justify-between px-8 py-6">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close camera"
              disabled={busy}
              onPress={() => setCamera(false)}
              className="h-14 w-14 items-center justify-center rounded-full bg-white/15 active:bg-white/25"
            >
              <X size={24} color="#FFFFFF" />
            </Pressable>
            <Pressable
              testID="bill-shutter"
              accessibilityRole="button"
              accessibilityLabel="Capture page"
              disabled={!ready || busy}
              onPress={() => void take()}
              className="h-20 w-20 items-center justify-center rounded-full border-4 border-white"
              style={{ opacity: !ready || busy ? 0.5 : 1 }}
            >
              <View className="h-16 w-16 rounded-full bg-white" />
            </Pressable>
            <Text className="w-14 text-center text-xs" style={{ color: '#FFFFFF' }}>
              {pages.length ? `${pages.length}` : ''}
            </Text>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const PAGE = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;

function PickRow({
  label,
  value,
  avatar,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  avatar?: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}, change`}
      disabled={disabled}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-3 px-3 py-2 active:bg-muted"
    >
      {avatar ? <Avatar name={avatar} /> : null}
      <View className="min-w-0 flex-1">
        <Text className="text-xs text-muted-foreground">{label}</Text>
        <Text numberOfLines={1} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {value}
        </Text>
      </View>
      <ChevronDown size={20} color={colors['slate-500']} />
    </Pressable>
  );
}
