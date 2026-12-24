import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Check, CircleCheck, RotateCcw, UserSearch } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { getCustomer } from '../api/customers-api';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { CURRENCIES, nextSubmission, type Currency, type Submission } from '../funds/funds-model';
import { BottomSheet, DateField, DockedBar, InlineError, PrimaryButton, ProfileHeader } from '../kit';
import { localDate } from '../lookup/filters';
import { CustomersScreen } from '../lookup/screens/CustomersScreen';
import { useLookup } from '../lookup/useLookup';
import { OutboxStatus } from '../offline/OutboxStatus';
import { queryKeys } from '../query/keys';
import { useColors } from '../theme/ThemeProvider';
import { saveDeposit } from './deposit-actions';
import { DepositInvoiceChoice } from './DepositInvoiceChoice';
import { depositPayload, extraText, receiptBoxes, type DepositForm, type DepositMethod } from './deposit-model';
import { depositInvoices } from './deposit-reads';
import { useBranchBoxes } from './useBranchBoxes';

const METHODS: { value: DepositMethod | 'CHECK'; label: string }[] = [
  { value: 'CASH', label: 'Cash' }, { value: 'CARD', label: 'Card' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' }, { value: 'CHECK', label: 'Cheque' }, { value: 'OTHER', label: 'Other' },
];
const emptyForm = (customerId: string | null): DepositForm =>
  ({ customerId, invoiceId: null, amount: '', currency: 'USD', method: 'CASH', boxId: null, note: '', date: localDate() });

/** The one form for a new deposit: from the Deposits list, a customer's page or the payment screen. */
export function AddDepositScreen() {
  const { customerId: known } = useLocalSearchParams<{ customerId?: string }>();
  const { client, key, scope, session } = useLookup(), router = useRouter(), colors = useColors(), queries = useQueryClient(), { height } = useWindowDimensions();
  const cloud = session.mode === 'cloud', admin = (cloud ? session.cloudPairing?.role : session.user?.role) === 'ADMIN';
  const [form, setForm] = useState(() => emptyForm(known ?? null));
  const [picking, setPicking] = useState(!known);
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ actionId: string | null } | null>(null);
  const submission = useRef<Submission | null>(null);
  const change = (patch: Partial<DepositForm>) => setForm((current) => ({ ...current, ...patch }));
  const customerId = form.customerId ?? '';

  const customer = useQuery({ queryKey: key('customer', { id: customerId }), queryFn: () => getCustomer(client, customerId), enabled: Boolean(customerId) });
  const invoices = useQuery({ queryKey: key('deposit-invoices', { customerId }), queryFn: () => depositInvoices(client, customerId), enabled: Boolean(customerId) });
  const branchId = customer.data?.branchId ?? scope.branchId;
  const boxes = useBranchBoxes(branchId, admin && form.method !== 'CASH');
  const choices = receiptBoxes(boxes.data ?? [], { admin, branchId, currency: form.currency, method: form.method });

  if (!session.can('payments.create')) return <EmptyState title="Add deposit" message="Your role cannot take customer payments." />;

  const chooseMethod = (method: DepositMethod | 'CHECK') => {
    if (method !== 'CHECK') return change({ method, boxId: null });
    // A cheque needs its own details and photos.
    router.replace({ pathname: '/(tabs)/sell/customer/[id]/cheque', params: { id: customerId, targetType: 'ADVANCE', ...(form.invoiceId ? { targetId: form.invoiceId } : {}) } });
  };
  const save = async () => {
    if (saving || !customer.data) return;
    setSaving(true); setError('');
    try {
      const payload = depositPayload(form, admin);
      const { randomUUID } = await import('expo-crypto');
      // One request for one form: pressing Save again after a lost connection never records the money twice.
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      const row = await saveDeposit({ type: 'deposit.create', key: submission.current.key, payload, branchId,
        summary: `Deposit ${formatMoney(payload.amount, payload.currency)} · ${customer.data.name}` }, { cloud, client });
      void queries.invalidateQueries({ queryKey: queryKeys.scope(scope) });
      setSaved({ actionId: row?.id ?? null });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const another = () => { submission.current = null; setSaved(null); setForm(emptyForm(known ?? null)); setPicking(!known); };

  if (saved)
    return (
      <View className="flex-1 bg-background">
        <Stack.Screen options={{ title: 'Deposit' }} />
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {saved.actionId ? <OutboxStatus id={saved.actionId} /> : (
            <View className="flex-row items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4">
              <CircleCheck size={22} color={colors['emerald-700']} />
              <Text className="flex-1 font-sans-semibold text-sm text-emerald-700">Deposit saved</Text>
            </View>
          )}
          <PrimaryButton label="Another deposit" icon={RotateCcw} variant="outline" onPress={another} />
        </ScrollView>
        <DockedBar><PrimaryButton label="Done" icon={Check} onPress={() => router.back()} /></DockedBar>
      </View>
    );

  const extra = extraText(form, invoices.data?.find((item) => item.id === form.invoiceId));
  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: 'Add deposit' }} />
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
        {customer.data ? <ProfileHeader name={customer.data.name} meta={customer.data.phone} /> : null}
        {customer.isError ? <InlineError message={customer.error.message} onRetry={() => void customer.refetch()} /> : null}
        {known ? null : <PrimaryButton testID="deposit-customer" size="compact" variant="outline" icon={UserSearch} label={customerId ? 'Change customer' : 'Choose customer'} onPress={() => setPicking(true)} />}
        {error ? <InlineError message={error} /> : null}
        {customerId ? (
          <>
            <AppInput label={`Amount (${form.currency})`} required testID="deposit-amount" keyboardType="decimal-pad" value={form.amount} onChangeText={(amount) => change({ amount })} />
            <ChoiceChips<Currency> label="Currency" options={CURRENCIES.map((value) => ({ value, label: value }))} value={form.currency} onChange={(currency) => change({ currency, boxId: null })} />
            <ChoiceChips label="Paid by" options={METHODS.filter(({ value }) => value !== 'CHECK' || cloud)} value={form.method} onChange={chooseMethod} />
            {form.method === 'CASH' ? <Text className="text-[13px] text-muted-foreground">Goes into your own cash</Text> : null}
            {choices.length ? (
              <ChoiceChips label="Goes into" value={form.boxId ?? ''} onChange={(id) => change({ boxId: id || null })}
                options={[...(form.method === 'OTHER' ? [] : [{ value: '', label: 'Shop bank box' }]), ...choices.map((box) => ({ value: box.id, label: box.name }))]} />
            ) : null}
            {boxes.isError ? <InlineError message={boxes.error.message} onRetry={() => void boxes.refetch()} /> : null}
            {admin && boxes.data && form.method !== 'CASH' && !choices.length ? <Text className="text-sm text-red-700">{`No open ${form.currency} box in this branch.`}</Text> : null}
            {admin ? <View className="flex-row"><DateField testID="deposit-date" label="Date" value={form.date} onChange={(date) => change({ date })} /></View> : null}
            <DepositInvoiceChoice optional invoices={invoices.data ?? []} value={form.invoiceId} onChange={(invoiceId) => change({ invoiceId })} />
            {invoices.isError ? <InlineError message="Invoices not loaded" onRetry={() => void invoices.refetch()} /> : null}
            {extra ? <Text className="text-sm text-muted-foreground">{extra}</Text> : null}
            <AppInput label="Note" maxLength={1000} value={form.note} onChangeText={(note) => change({ note })} />
          </>
        ) : null}
      </ScrollView>
      {customerId ? <DockedBar><PrimaryButton testID="deposit-save" label="Save deposit" icon={Check} loading={saving} disabled={!customer.data} onPress={() => void save()} /></DockedBar> : null}
      <BottomSheet title="Customers" visible={picking} onClose={() => setPicking(false)} scrollable={false}>
        <View style={{ height: Math.max(220, Math.min(560, height * 0.7)) }}>
          <CustomersScreen onSelect={(id) => { change({ customerId: id, invoiceId: null, boxId: null }); setPicking(false); }} />
        </View>
      </BottomSheet>
    </View>
  );
}
