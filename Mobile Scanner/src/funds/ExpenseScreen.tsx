import { useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useRouter } from 'expo-router';
import { Image, ScrollView, View } from 'react-native';
import { Camera, Check, Receipt, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { DockedBar, InlineError, PrimaryButton } from '../kit';
import { ChoiceChips, CloudOnly, fundsMoney } from './FundsParts';
import { PartialQueueError, queueExpense } from './funds-actions';
import { buildExpensePayload, cashHeld, CURRENCIES, expenseCategories, nextSubmission, type Currency, type ExpenseForm, type Submission } from './funds-model';
import { prepareExpensePhoto } from './expense-photo';
import { useFunds } from './useFunds';

/** A shop expense paid from my own box, with an optional receipt photo. */
export function ExpenseScreen() {
  return (
    <CloudOnly>
      <Expense />
    </CloudOnly>
  );
}

function Expense() {
  const router = useRouter(),
    colors = useColors();
  const funds = useFunds();
  const [form, setForm] = useState<ExpenseForm>({ categoryId: '', amount: '', currency: 'USD', note: '', payee: '' });
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const categories = expenseCategories(funds.data?.categories ?? []);
  const set = (field: keyof ExpenseForm) => (value: string) => setForm((current) => ({ ...current, [field]: value }));

  if (funds.data && !funds.data.myCash?.response.canRecordExpense)
    return <EmptyState title="Expenses" message="An admin or accountant records expenses." />;

  const takePhoto = async () => {
    setError('');
    try {
      const access = await ImagePicker.requestCameraPermissionsAsync();
      if (!access.granted) {
        setError('Allow camera access to photograph the receipt');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      setPhoto(await prepareExpensePhoto(result.assets[0]));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the photo');
    }
  };
  const save = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = buildExpensePayload(form, { boxes: funds.data?.boxes ?? [], categories: funds.data?.categories ?? [], branchId: funds.branchId, userId: funds.userId });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, photo }, randomUUID);
      const category = categories.find((item) => item.id === payload.categoryId)?.nameEn ?? 'Expense';
      const result = await queueExpense(submission.current.key, payload, category, photo);
      setQueued([result.expense.id, ...(result.photo ? [result.photo.id] : [])]);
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
        <Stack.Screen options={{ title: 'Expense' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4">
            {error ? <InlineError message={error} /> : null}
            {queued.map((id) => (
              <OutboxStatus key={id} id={id} />
            ))}
          </ScrollView>
          <DockedBar>
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        </View>
      </>
    );

  const held = cashHeld(funds.data?.myCash?.response).find((item) => item.currency === form.currency);
  return (
    <>
      <Stack.Screen options={{ title: 'New expense' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {error ? <InlineError message={error} /> : null}
          {categories.length ? (
            <ChoiceChips label="Category" options={categories.map((item) => ({ value: item.id, label: item.nameEn }))} value={form.categoryId} onChange={set('categoryId')} />
          ) : (
            <Text className="text-sm text-muted-foreground">Waiting for the categories from the shop PC</Text>
          )}
          <ChoiceChips<Currency> label="Currency" options={CURRENCIES.map((value) => ({ value, label: value }))} value={form.currency} onChange={(currency) => setForm((current) => ({ ...current, currency }))} />
          <AppInput label={`Amount (${form.currency})`} testID="expense-amount" keyboardType="decimal-pad" value={form.amount} onChangeText={set('amount')}
            hint={`Paid from my box · ${fundsMoney(held?.balance, form.currency)}`} />
          <AppInput label="Note (optional)" value={form.note} onChangeText={set('note')} />
          <AppInput label="Paid to" value={form.payee} onChangeText={set('payee')} />
          {photo ? (
            <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3">
              <Image source={{ uri: photo }} style={{ width: 64, height: 64, borderRadius: 12 }} />
              <Text className="flex-1 text-sm text-foreground">Receipt photo</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Remove the photo" onPress={() => setPhoto(null)} className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                <X size={18} color={colors.foreground} />
              </Pressable>
            </View>
          ) : (
            <PrimaryButton label="Receipt photo" icon={Camera} variant="outline" onPress={() => void takePhoto()} />
          )}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="expense-save" label="Save expense" icon={Receipt} loading={saving} onPress={() => void save()} />
        </DockedBar>
      </View>
    </>
  );
}
