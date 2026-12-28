import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Image, ScrollView, View } from 'react-native';
import { Camera, Check, Landmark, X } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { CheckRow } from '../screens/CheckRow';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { DateField, DockedBar, InlineError, PrimaryButton } from '../kit';
import { getCustomer } from '../api/customers-api';
import { getPaymentTargets } from '../api/sales-write-api';
import { useLookup } from '../lookup/useLookup';
import { localDate } from '../lookup/filters';
import { openObligations } from '../sales/payment-model';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { CURRENCIES, nextSubmission, type Currency, type Submission } from '../funds/funds-model';
import { prepareExpensePhoto } from '../funds/expense-photo';
import { DepositInvoiceChoice } from '../deposits/DepositInvoiceChoice';
import { depositInvoices } from '../deposits/deposit-reads';
import { queueChequeReceive } from './cheque-actions';
import { buildChequeReceivePayload, chequeTargetParam, type ChequeSide, type ChequeTarget, type TakeChequeForm } from './cheque-model';

const ADVANCE = 'advance';
const targetKey = (target: ChequeTarget | null) => (!target ? '' : target.target === 'ADVANCE' ? ADVANCE : `${target.target}:${target.targetId}`);

/**
 * Take a customer's cheque: bank, number, due date, amount, what it pays,
 * and front and back photos. The PC records it into the cheque wallet when
 * the shop PC applies it; the photos follow as their own actions.
 */
export function TakeChequeScreen() {
  const { id = '', targetType, targetId } = useLocalSearchParams<{ id: string; targetType?: string; targetId?: string }>();
  const { client, key, session } = useLookup();
  if (session.mode !== 'cloud')
    return <EmptyState title="Take a cheque" message="Pair this phone with the cloud to take a cheque, or record it on the shop PC." />;
  if (!session.can('payments.create')) return <EmptyState title="Take a cheque" message="Your role cannot take customer payments." />;
  return <TakeCheque id={id} client={client} lookupKey={key} initialTarget={chequeTargetParam(targetType, targetId)} />;
}

function TakeCheque({ id, client, lookupKey, initialTarget }: {
  id: string; client: ReturnType<typeof useLookup>['client']; lookupKey: ReturnType<typeof useLookup>['key']; initialTarget: ChequeTarget | null;
}) {
  const router = useRouter(),
    colors = useColors();
  const customer = useQuery({ queryKey: lookupKey('customer', { id }), queryFn: () => getCustomer(client, id) });
  const targets = useQuery({ queryKey: lookupKey('payment-targets', { id }), queryFn: () => getPaymentTargets(client, id) });
  const [form, setForm] = useState<TakeChequeForm>({ bankName: '', number: '', dueDate: localDate(), amount: '', currency: 'USD', drawer: '', target: initialTarget, note: '' });
  const [photos, setPhotos] = useState<Partial<Record<ChequeSide, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const set = (field: 'bankName' | 'number' | 'amount' | 'drawer' | 'note' | 'dueDate') => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const name = customer.data?.name ?? targets.data?.customer.name ?? 'Customer';
  const kept = form.target?.target === 'ADVANCE' ? form.target : null;
  const invoices = useQuery({ queryKey: lookupKey('deposit-invoices', { customerId: id }), queryFn: () => depositInvoices(client, id), enabled: Boolean(kept) });
  const obligations = openObligations(targets.data);
  const choices = [
    ...obligations.map((item) => ({ value: `${item.targetType}:${item.id}`, label: `${item.description || (item.targetType === 'DEBT' ? 'Debt' : 'Plan')} · ${formatMoney(item.remainingBalance)}` })),
    { value: ADVANCE, label: 'Keep as deposit' },
  ];
  const chooseTarget = (value: string) => {
    if (value === ADVANCE) return setForm((current) => ({ ...current, target: { target: 'ADVANCE' } }));
    const [type, targetId] = value.split(':') as ['DEBT' | 'INSTALLMENT_PLAN', string];
    setForm((current) => ({ ...current, target: { target: type, targetId } }));
  };

  const takePhoto = async (side: ChequeSide) => {
    setError('');
    try {
      const access = await ImagePicker.requestCameraPermissionsAsync();
      if (!access.granted) {
        setError('Allow camera access to photograph the cheque');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const uri = await prepareExpensePhoto(result.assets[0]);
      setPhotos((current) => ({ ...current, [side]: uri }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the photo');
    }
  };
  const save = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = buildChequeReceivePayload(form, { customerId: id, customerName: name, today: localDate() });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, photos }, randomUUID);
      const rows = await queueChequeReceive(submission.current.key, payload, name, photos);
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
        <Stack.Screen options={{ title: 'Cheque' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4">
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

  return (
    <>
      <Stack.Screen options={{ title: 'Take a cheque' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          <Text className="font-sans-bold text-lg text-foreground" style={{ writingDirection: 'auto' }}>{name}</Text>
          {error ? <InlineError message={error} /> : null}
          <AppInput label="Bank" required testID="cheque-bank" value={form.bankName} onChangeText={set('bankName')} />
          <AppInput label="Cheque number" required testID="cheque-number" value={form.number} onChangeText={set('number')} />
          <CheckRow checked={form.allowDuplicate ?? false} label="Repeated cheque number" hint="Tick this if the number and bank are already recorded"
            onPress={() => setForm((current) => ({ ...current, allowDuplicate: !current.allowDuplicate }))} />
          <DateField label="Due date" quick="future" value={form.dueDate} onChange={set('dueDate')} testID="cheque-due" />
          <ChoiceChips<Currency> label="Currency" options={CURRENCIES.map((value) => ({ value, label: value }))} value={form.currency}
            onChange={(currency) => setForm((current) => ({ ...current, currency }))} />
          <AppInput label={`Amount (${form.currency})`} required testID="cheque-amount" keyboardType="decimal-pad" value={form.amount} onChangeText={set('amount')} />
          {targets.isPending ? (
            <Text className="text-sm text-muted-foreground">Loading open debts</Text>
          ) : (
            <ChoiceChips label="Pays" options={choices} value={targetKey(form.target)} onChange={chooseTarget} />
          )}
          {kept ? <DepositInvoiceChoice optional invoices={invoices.data ?? []} value={kept.salesOrderId ?? null}
            onChange={(salesOrderId) => setForm((current) => ({ ...current, target: { target: 'ADVANCE', ...(salesOrderId ? { salesOrderId } : {}) } }))} /> : null}
          {kept && invoices.isError ? <InlineError message="Invoices not loaded" onRetry={() => void invoices.refetch()} /> : null}
          <AppInput label="Drawer" placeholder={name} value={form.drawer} onChangeText={set('drawer')} />
          <AppInput label="Note" value={form.note} onChangeText={set('note')} />
          <View className="flex-row gap-3">
            {(['front', 'back'] as const).map((side) => {
              const uri = photos[side];
              const label = side === 'front' ? 'Front' : 'Back';
              return uri ? (
                <View key={side} className="flex-1 flex-row items-center gap-2 rounded-2xl border border-border bg-card p-2">
                  <Image source={{ uri }} style={{ width: 56, height: 56, borderRadius: 10 }} />
                  <Text className="flex-1 text-sm text-foreground">{label}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Remove the ${side} photo`}
                    onPress={() => setPhotos((current) => ({ ...current, [side]: undefined }))}
                    className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                    <X size={18} color={colors.foreground} />
                  </Pressable>
                </View>
              ) : (
                <View key={side} className="flex-1">
                  <PrimaryButton testID={`cheque-photo-${side}`} label={label} icon={Camera} variant="outline" onPress={() => void takePhoto(side)} />
                </View>
              );
            })}
          </View>
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="cheque-save" label="Save cheque" icon={Landmark} loading={saving} onPress={() => void save()} />
        </DockedBar>
      </View>
    </>
  );
}
