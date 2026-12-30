import { useCallback, useRef, useState } from 'react';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Receipt, ScanLine, Search, ShieldCheck, UserRound, Wrench, X } from 'lucide-react-native';
import { formatDateTime } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useOutbox } from '../offline/useOutbox';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, DockedBar, EntityRow, InlineError, PrimaryButton, RowGroup, StatusPill, displayDate } from '../kit';
import { CustomersScreen } from '../lookup/screens/CustomersScreen';
import { localDate } from '../lookup/filters';
import { ProductPicker } from '../sales/ProductPicker';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { RepairsCloudOnly } from './RepairParts';
import { queueWarrantyLookup } from './repair-actions';
import { takeScanned } from './scan-handoff';
import { STATUS_LABELS, WARRANTY_LABELS, jobStatus, warrantyHeadline, warrantyPayload, type WarrantyResult } from './repair-model';

/**
 * Warranty check: the shop PC answers with its own warranty decisions on
 * repair jobs for this device, and (with a customer) when they bought it.
 */
export function WarrantyScreen() {
  return (
    <RepairsCloudOnly title="Warranty check">
      <Warranty />
    </RepairsCloudOnly>
  );
}

function Warranty() {
  const router = useRouter(),
    colors = useColors(),
    { height } = useWindowDimensions();
  const [product, setProduct] = useState<{ id: string; label: string } | null>(null);
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [serial, setSerial] = useState('');
  const [picker, setPicker] = useState<'customer' | 'product' | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  const outbox = useOutbox();
  const row = requestId ? outbox.data?.find((item) => item.id === requestId) : undefined;
  let result: WarrantyResult | null = null;
  if (row?.local_status === 'applied') {
    try {
      result = JSON.parse(row.result ?? 'null') as WarrantyResult;
    } catch {}
  }
  useFocusEffect(
    useCallback(() => {
      const scanned = takeScanned('warranty');
      if (scanned) setProduct({ id: scanned.id, label: [scanned.name, scanned.model].filter(Boolean).join(' ') });
    }, [])
  );

  const check = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = warrantyPayload({ productId: product?.id, serialNumber: serial, customerId: customer?.id });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      const queued = await queueWarrantyLookup(submission.current.key, payload, product?.label ?? serial.trim());
      setRequestId(queued.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const headline = result ? warrantyHeadline(result, localDate()) : null;
  const sheetHeight = { height: Math.max(220, Math.min(560, height * 0.7)) };

  return (
    <>
      <Stack.Screen options={{ title: 'Warranty check' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-24 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {error ? <InlineError message={error} /> : null}
          {product ? (
            <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-card p-3">
              <Text className="flex-1 font-sans-semibold text-sm text-foreground" style={{ writingDirection: 'auto' }}>{product.label}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Remove the product" onPress={() => setProduct(null)}
                className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                <X size={18} color={colors.foreground} />
              </Pressable>
            </View>
          ) : (
            <View className="flex-row gap-3">
              <View className="flex-1">
                <PrimaryButton size="compact" label="Scan" icon={ScanLine} variant="outline" onPress={() => router.push({ pathname: '/scan', params: { purpose: 'warranty' } })} />
              </View>
              <View className="flex-1">
                <PrimaryButton size="compact" label="Find product" icon={Search} variant="outline" onPress={() => setPicker('product')} />
              </View>
            </View>
          )}
          <AppInput label="Serial number" testID="warranty-serial" autoCapitalize="characters" value={serial} onChangeText={setSerial} />
          <PrimaryButton size="compact" label={customer?.name ?? 'Customer (for purchase dates)'} icon={UserRound} variant="outline" onPress={() => setPicker('customer')} />
          {requestId && !result ? <OutboxStatus id={requestId} /> : null}
          {result && headline ? (
            <View className="gap-3">
              <StatusPill label={headline.label} tone={headline.tone} />
              {headline.job ? (
                <Text className="text-sm text-foreground">
                  {[WARRANTY_LABELS[headline.job.warrantyStatus], headline.job.warrantyProvider,
                    headline.job.warrantyExpiresAt ? `until ${displayDate(headline.job.warrantyExpiresAt)}` : null, `on ${headline.job.jobNumber}`].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              {result.jobs.length ? (
                <RowGroup>
                  {result.jobs.map((job) => (
                    <EntityRow key={job.id} icon={Wrench} name={`${job.device ?? job.jobNumber} · ${job.customerName}`}
                      meta={[displayDate(job.serviceCreatedDate), job.device, job.serialNumber ? `S/N ${job.serialNumber}` : null, WARRANTY_LABELS[job.warrantyStatus]].filter(Boolean).join(' · ')}
                      pill={{ label: STATUS_LABELS[job.status] ?? job.status, tone: jobStatus(job.status).tone }} />
                  ))}
                </RowGroup>
              ) : (
                <Text className="text-sm text-muted-foreground">No repair jobs for this device on the shop PC</Text>
              )}
              {result.purchases.length ? (
                <RowGroup>
                  {result.purchases.map((purchase) => (
                    <EntityRow key={purchase.orderNumber} icon={Receipt} name={`Bought ${displayDate(purchase.orderDate)}`}
                      meta={`${purchase.orderNumber} · Qty ${purchase.quantity}`} />
                  ))}
                </RowGroup>
              ) : customer ? (
                <Text className="text-sm text-muted-foreground">{`No purchase of this product by ${customer.name}`}</Text>
              ) : null}
              <Text className="text-xs text-muted-foreground">{`As of ${formatDateTime(result.updatedAt)}`}</Text>
            </View>
          ) : null}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="warranty-check" label="Check warranty" icon={ShieldCheck} loading={saving} onPress={() => void check()} />
        </DockedBar>
      </View>
      <BottomSheet title={picker === 'product' ? 'Products' : 'Customers'} visible={Boolean(picker)} onClose={() => setPicker(null)}>
        {picker === 'product' ? (
          <View style={sheetHeight}>
            <ProductPicker onSelect={(item) => { setProduct({ id: item.id, label: [item.name, item.model].filter(Boolean).join(' ') }); setPicker(null); }} />
          </View>
        ) : null}
        {picker === 'customer' ? (
          <View style={sheetHeight}>
            <CustomersScreen onSelect={(id, name) => { setCustomer({ id, name }); setPicker(null); }} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}
