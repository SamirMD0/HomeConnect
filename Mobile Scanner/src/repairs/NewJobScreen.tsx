import { useCallback, useRef, useState } from 'react';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Image, ScrollView, View, useWindowDimensions } from 'react-native';
import { Camera, Check, ScanLine, Search, UserPlus, UserRound, Wrench, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, DateField, DockedBar, InlineError, PrimaryButton } from '../kit';
import { QuantityStepper } from '../stock/QuantityStepper';
import { CustomersScreen } from '../lookup/screens/CustomersScreen';
import { useLookup } from '../lookup/useLookup';
import { QuickCustomerForm } from '../customers/QuickCustomerForm';
import type { CustomerPick } from '../customers/quick-customer';
import { ProductPicker } from '../sales/ProductPicker';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { RepairsCloudOnly } from './RepairParts';
import { queueNewJob } from './repair-actions';
import { todayIso } from './repair-answers';
import { useDevicePhotos } from './useDevicePhotos';
import { takeScanned } from './scan-handoff';
import {
  MAX_NEW_PHOTOS, REQUEST_TYPE_LABELS, WARRANTY_LABELS, buildCreateJobPayload, emptyJobForm,
  type NewJobForm, type RequestType, type WarrantyStatus,
} from './repair-model';

/**
 * Take a device in for repair: customer, device (scanned, searched or typed),
 * serial, fault, accessories and intake photos. The shop PC opens the job when
 * it applies the action; each photo follows as its own action.
 */
export function NewJobScreen() {
  return (
    <RepairsCloudOnly title="New repair">
      <NewJob />
    </RepairsCloudOnly>
  );
}

function NewJob() {
  const router = useRouter(),
    colors = useColors(),
    { height } = useWindowDimensions();
  const [form, setForm] = useState<NewJobForm>(() => ({ ...emptyJobForm(), received: todayIso() }));
  const [picker, setPicker] = useState<'customer' | 'product' | 'newCustomer' | null>(null);
  const lookup = useLookup();
  const quickContext = { cloud: lookup.session.mode === 'cloud', client: { ...lookup.client, branchId: lookup.scope.branchId } };
  const pickCustomer = (pick: CustomerPick) => {
    setForm((current) => ({ ...current, customerName: pick.customerName,
      customerId: pick.kind === 'existing' ? pick.customerId : '', customerActionId: pick.kind === 'queued' ? pick.customerActionId : '' }));
    setPicker(null);
  };
  const [error, setError] = useState('');
  const { photos, setPhotos, take: takePhoto } = useDevicePhotos(setError);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const set = (field: keyof NewJobForm) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const pickDevice = (device: { id: string; name: string; model?: string | null }) =>
    setForm((current) => ({ ...current, productId: device.id, productName: [device.name, device.model].filter(Boolean).join(' ') }));

  // A product scanned with the phone's scanner comes back here.
  useFocusEffect(
    useCallback(() => {
      const scanned = takeScanned('repair');
      if (scanned) pickDevice(scanned);
    }, [])
  );

  const save = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = buildCreateJobPayload(form, todayIso());
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, photos }, randomUUID);
      const label = `${form.customerName} · ${form.productName || form.deviceName.trim()}${form.quantity > 1 ? ` × ${form.quantity}` : ''}`;
      const rows = await queueNewJob(submission.current.key, payload, label, photos);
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
        <Stack.Screen options={{ title: 'New repair' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-24 pt-4">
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

  const sheetHeight = { height: Math.max(220, Math.min(560, height * 0.7)) };
  return (
    <>
      <Stack.Screen options={{ title: 'New repair' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-24 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {error ? <InlineError message={error} /> : null}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <PrimaryButton size="compact" testID="repair-customer" label={form.customerName || 'Choose customer'} icon={UserRound} variant="outline" onPress={() => setPicker('customer')} />
            </View>
            <View>
              <PrimaryButton size="compact" testID="repair-new-customer" label="New" icon={UserPlus} variant="outline" onPress={() => setPicker('newCustomer')} />
            </View>
          </View>
          {form.customerActionId ? (
            <Text className="text-xs text-muted-foreground">New customer: the shop PC adds them first, then opens this repair.</Text>
          ) : null}
          {form.productId ? (
            <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-card p-3">
              <Text className="flex-1 font-sans-semibold text-sm text-foreground" style={{ writingDirection: 'auto' }}>{form.productName}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Remove the product"
                onPress={() => setForm((current) => ({ ...current, productId: '', productName: '' }))}
                className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                <X size={18} color={colors.foreground} />
              </Pressable>
            </View>
          ) : (
            <>
              <View className="flex-row gap-3">
                <View className="flex-1">
                  <PrimaryButton size="compact" testID="repair-scan" label="Scan" icon={ScanLine} variant="outline"
                    onPress={() => router.push({ pathname: '/scan', params: { purpose: 'repair' } })} />
                </View>
                <View className="flex-1">
                  <PrimaryButton size="compact" label="Find product" icon={Search} variant="outline" onPress={() => setPicker('product')} />
                </View>
              </View>
              <AppInput label="Device" testID="repair-device" placeholder="Or type the device" value={form.deviceName} onChangeText={set('deviceName')} />
              {form.deviceName.trim() ? <AppInput label="Model" value={form.deviceModel} onChangeText={set('deviceModel')} /> : null}
              {form.deviceName.trim() ? <AppInput label="Brand" value={form.deviceBrand} onChangeText={set('deviceBrand')} /> : null}
              {form.deviceName.trim() ? <AppInput label="Product notes" value={form.deviceNotes} onChangeText={set('deviceNotes')} /> : null}
            </>
          )}
          <View className="gap-1.5">
            <Text className="font-sans-medium text-sm text-muted-foreground">Quantity</Text>
            <QuantityStepper label="Quantity" min={1} size="compact" value={form.quantity} onChange={(quantity) => setForm((current) => ({ ...current, quantity: Math.min(999, quantity) }))} />
          </View>
          <AppInput label="Serial number" hint={form.quantity > 1 ? 'More than one unit? Write their serial numbers with a comma between them.' : undefined} testID="repair-serial" autoCapitalize="characters" value={form.serialNumber} onChangeText={set('serialNumber')} />
          <AppInput label="Reported problem" required multiline testID="repair-issue" value={form.issue} onChangeText={set('issue')} />
          <AppInput label="Accessories received" testID="repair-accessories" placeholder="Charger, remote, box…" value={form.accessories} onChangeText={set('accessories')} />
          <ChoiceChips<RequestType> label="Service type" options={(Object.keys(REQUEST_TYPE_LABELS) as RequestType[]).map((value) => ({ value, label: REQUEST_TYPE_LABELS[value] }))}
            value={form.requestType} onChange={(requestType) => setForm((current) => ({ ...current, requestType }))} />
          {form.requestType === 'PART_REPLACEMENT' ? <AppInput label="Requested part" required value={form.requestedPart} onChangeText={set('requestedPart')} /> : null}
          {form.requestType === 'ON_CALL' ? (
            <View className="flex-row"><DateField label="Home visit" optional quick="future" value={form.homeVisit} onChange={set('homeVisit')} /></View>
          ) : null}
          <ChoiceChips<WarrantyStatus> label="Warranty" options={(Object.keys(WARRANTY_LABELS) as WarrantyStatus[]).map((value) => ({ value, label: WARRANTY_LABELS[value] }))}
            value={form.warrantyStatus} onChange={(warrantyStatus) => setForm((current) => ({ ...current, warrantyStatus }))} />
          {form.warrantyStatus === 'UNDER_WARRANTY' ? (
            <>
              <AppInput label="Warranty provider (optional)" value={form.warrantyProvider} onChangeText={set('warrantyProvider')} />
              <View className="flex-row"><DateField label="Warranty expiry" optional quick="future" value={form.warrantyExpiry} onChange={set('warrantyExpiry')} /></View>
            </>
          ) : null}
          <View className="flex-row"><DateField label="Date received" value={form.received} onChange={set('received')} /></View>
          <AppInput label="Estimate (USD)" keyboardType="decimal-pad" value={form.estimate} onChangeText={set('estimate')} />
          <AppInput label="Note (optional)" multiline value={form.notes} onChangeText={set('notes')} />
          <View className="flex-row flex-wrap gap-2">
            {photos.map((uri, index) => (
              <View key={uri} className="relative">
                <Image source={{ uri }} style={{ width: 72, height: 72, borderRadius: 12 }} />
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove photo ${index + 1}`}
                  onPress={() => setPhotos((current) => current.filter((item) => item !== uri))}
                  className="absolute -right-2 -top-2 h-8 w-8 items-center justify-center rounded-full border border-border bg-card">
                  <X size={14} color={colors.foreground} />
                </Pressable>
              </View>
            ))}
          </View>
          {photos.length < MAX_NEW_PHOTOS ? (
            <PrimaryButton size="compact" testID="repair-photo" label={photos.length ? `Photo ${photos.length + 1}` : 'Photo of the device'} icon={Camera} variant="outline" onPress={() => void takePhoto()} />
          ) : null}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="repair-save" label="Save repair" icon={Wrench} loading={saving} onPress={() => void save()} />
        </DockedBar>
      </View>
      <BottomSheet title={picker === 'product' ? 'Products' : picker === 'newCustomer' ? 'New customer' : 'Customers'} visible={Boolean(picker)}
        onClose={() => setPicker(null)}>
        {picker === 'newCustomer' ? <QuickCustomerForm context={quickContext} onPicked={pickCustomer} /> : null}
        {picker === 'product' ? (
          <View style={sheetHeight}>
            <ProductPicker onSelect={(product) => { pickDevice(product); setPicker(null); }} />
          </View>
        ) : null}
        {picker === 'customer' ? (
          <View style={sheetHeight}>
            <CustomersScreen onSelect={(customerId, customerName) => pickCustomer({ kind: 'existing', customerId, customerName })} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}
