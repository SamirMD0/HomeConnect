import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, ScrollView, TextInput, View } from 'react-native';
import { Check, CircleCheck, ClipboardCheck, Receipt, RotateCcw, Trash2, User } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { DateField } from '../kit/DateField';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { getCustomerFinancial } from '../api/customers-api';
import { getPaymentTargets, recordPayment } from '../api/sales-write-api';
import { useSalesDraft } from './useSalesDraft';
import { buildPaymentPayload } from './payloads';
import type { PaymentForm, PaymentPayload } from './contracts';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { customerPaymentAction } from '../offline/action-payloads';
import {
  BottomSheet,
  ChoiceChip,
  DockedBar,
  EntityRowSkeleton,
  FormBlock,
  HeaderIcon,
  InfoRows,
  InlineError,
  MoneyHero,
  PrimaryButton,
  ProfileHeader,
  StatusPill,
  displayDate,
} from '../kit';
import { allocationRule, canChoosePaymentDate, datedPaymentForm, methodLabels, openObligations, takeChequeRoute } from './payment-model';
import { addDepositRoute } from '../deposits/deposit-model';
import { localDate } from '../lookup/filters';
import { cleanDescription } from '../customers/customer-model';

/**
 * Take a payment from one customer: what it is for (one open debt or plan),
 * a big amount, how it was paid, then a review sheet and a docked confirm.
 * The PC allocates and records it; the draft, idempotency key and retry
 * behaviour are unchanged.
 */
export function PaymentScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    router = useRouter(),
    colors = useColors();
  const draft = useSalesDraft<PaymentForm, PaymentPayload>('payment', id),
    form = draft.record?.form;
  const [reviewing, setReviewing] = useState(false),
    [reviewError, setReviewError] = useState(''),
    [more, setMore] = useState(false),
    [reviewAmount, setReviewAmount] = useState('');
  const role = draft.session.user?.role,
    chooseDate = canChoosePaymentDate(role);
  const permitted = draft.session.can('payments.create'),
    locked = draft.record?.phase === 'submitted' || draft.mutation.isPending;
  const targets = useQuery({
    queryKey: draft.key('payment-targets', { id }),
    queryFn: () => getPaymentTargets(draft.client, id),
    enabled: permitted && Boolean(form) && !locked,
  });
  const saved = draft.record?.result;
  const balance = useQuery({
    queryKey: draft.key('customer-financial', { id }),
    queryFn: () => getCustomerFinancial(draft.client, id),
    enabled: permitted && saved?.kind === 'payment',
  });
  if (!permitted) return <Redirect href="/(tabs)/sell" />;
  const change = <K extends keyof PaymentForm>(key: K, value: PaymentForm[K]) => {
    if (form) draft.edit({ ...form, [key]: value });
  };
  const submit = () =>
    draft.mutation.mutate({
      build: (values, key) => buildPaymentPayload(datedPaymentForm(values, role, localDate()), key),
      send: async (payload, original) => {
        if (draft.session.mode === 'cloud') {
          const action = await enqueueCloudAction({
            type: 'customer_payment.create',
            submissionKey: payload.idempotencyKey,
            branchId: draft.scope.branchId,
            payload: customerPaymentAction(original, payload),
            summary: `Receipt ${payload.amount} · ${original.customerName || 'Customer'}`,
          });
          return { kind: 'queued', actionId: action.id };
        }
        const result = await recordPayment(draft.client, original, payload);
        const paymentId = result.payments.find((payment) => payment.idempotencyKey === payload.idempotencyKey)?.id ?? null;
        return { kind: 'payment', customerId: original.customerId, paymentId };
      },
    });
  const discard = () =>
    Alert.alert('Discard saved form?', 'This removes the unsaved receipt from this phone.', [
      { text: 'Keep form', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void draft.discard().catch((failure: Error) => draft.setError(failure.message)) },
    ]);
  const another = () => void draft.discard().catch((failure: Error) => draft.setError(failure.message));
  /** Same checks as the save (buildPaymentPayload), shown before the review sheet. */
  const review = () => {
    if (!form) return;
    setReviewError('');
    try {
      // Show the amount exactly as it will be sent (validated, two decimals).
      setReviewAmount(buildPaymentPayload(form, 'review-check').amount);
      setReviewing(true);
    } catch (failure) {
      setReviewError((failure as Error).message);
    }
  };
  const data = targets.data;
  const obligations = openObligations(data);
  const name = data?.customer.name ?? form?.customerName ?? 'Customer';

  /* ---------- After saving ---------- */
  if (saved?.kind === 'queued' || saved?.kind === 'payment')
    return (
      <>
        <Stack.Screen options={{ title: 'Receipt saved' }} />
        <View className="flex-1 bg-background">
          <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
            {saved.kind === 'queued' ? (
              <OutboxStatus id={saved.actionId} />
            ) : (
              <>
                <View className="flex-row items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4">
                  <CircleCheck size={22} color={colors['emerald-700']} />
                  <Text className="flex-1 font-sans-semibold text-sm text-emerald-700">The PC recorded this receipt</Text>
                </View>
                <MoneyHero
                  label="New balance"
                  value={balance.data ? formatMoney(balance.data.summary.totalOutstanding) : undefined}
                  error={balance.isError ? 'Not loaded' : undefined}
                />
                {!saved.paymentId ? <InlineError message="Saved, but no receipt id came back. Find it on the PC; do not pay again." /> : null}
              </>
            )}
            <View className="flex-row gap-3">
              <PrimaryButton label="Another" icon={RotateCcw} variant="outline" onPress={another} />
              <PrimaryButton label="Customer" icon={User} variant="outline" onPress={() => router.push({ pathname: '/(tabs)/sell/customer/[id]', params: { id } })} />
            </View>
          </ScrollView>
          {saved.kind === 'payment' && saved.paymentId ? (
            <DockedBar>
              <PrimaryButton label="View receipt" icon={Receipt} onPress={() => router.push({ pathname: '/(tabs)/sell/receipt/[id]', params: { id: saved.paymentId! } })} />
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
          title: 'New receipt',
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
              <ProfileHeader name={name} meta={data ? `Owes ${formatMoney(data.summary.totalOutstanding)}` : undefined} />
              {draft.error ? <InlineError message={draft.error} /> : null}
              {locked ? <InlineError message="This may already be saved. Retry gets the same record." /> : null}
              {reviewError ? <InlineError message={reviewError} /> : null}

              <View pointerEvents={locked ? 'none' : 'auto'} className={cn('gap-4', locked && 'opacity-60')}>
                <FormBlock title="Paying for" hint={form.targetId ? allocationRule(form.targetType) : 'Choose one'}>
                  {targets.isError ? <InlineError message={targets.error?.message ?? 'Not loaded'} onRetry={() => void targets.refetch()} /> : null}
                  {!data && !targets.isError ? <EntityRowSkeleton count={2} /> : null}
                  {data && obligations.length === 0 ? <Text className="text-sm text-muted-foreground">Nothing open to pay</Text> : null}
                  {obligations.map((target) => {
                    const selected = form.targetId === target.id && form.targetType === target.targetType;
                    return (
                      <Pressable
                        key={`${target.targetType}-${target.id}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`${cleanDescription(target.description)}, ${formatMoney(target.remainingBalance)} left`}
                        onPress={() =>
                          draft.edit({
                            ...form,
                            targetId: target.id,
                            targetType: target.targetType,
                            targetDescription: target.description,
                            customerName: data?.customer.name ?? form.customerName,
                          })
                        }
                        className={cn('min-h-14 flex-row items-center gap-3 rounded-xl border px-3 py-2.5', selected ? 'border-primary bg-brand-50' : 'border-border bg-card', 'active:opacity-80')}
                      >
                        <View className={cn('h-5 w-5 items-center justify-center rounded-full border-2', selected ? 'border-primary bg-primary' : 'border-slate-300')}>
                          {selected ? <Check size={12} color={colors['primary-foreground']} /> : null}
                        </View>
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text numberOfLines={2} className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                            {cleanDescription(target.description)}
                          </Text>
                          <StatusPill label={target.targetType === 'DEBT' ? 'Debt' : 'Plan'} />
                        </View>
                        <Text className="font-sans-bold text-sm" style={{ fontVariant: ['tabular-nums'] }}>
                          {formatMoney(target.remainingBalance)}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable testID="payment-add-deposit" accessibilityRole="link" disabled={locked} hitSlop={8} className="self-start py-1" onPress={() => router.push(addDepositRoute(id))}>
                    <Text className="font-sans-semibold text-sm text-primary">Add deposit</Text>
                  </Pressable>
                </FormBlock>

                <FormBlock title="Amount">
                  <View className="flex-row items-center gap-3 rounded-2xl bg-muted px-4">
                    <Text className="font-sans-bold text-3xl text-muted-foreground">$</Text>
                    <TextInput
                      maxFontSizeMultiplier={FONT_SCALE_CAP}
                      testID="payment-amount"
                      accessibilityLabel="Receipt amount in USD"
                      value={form.amount}
                      onChangeText={(value) => change('amount', value)}
                      editable={!locked}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                      className="h-16 flex-1 font-sans-bold text-3xl text-foreground"
                      style={{ fontVariant: ['tabular-nums'] }}
                    />
                  </View>
                  <View className="flex-row gap-2">
                    {/* The phone's payment payload is USD only (no currency field); LBP is taken on the PC. */}
                    <ChoiceChip label="USD" selected />
                  </View>
                </FormBlock>

                <FormBlock title="Paid by">
                  <View className="flex-row flex-wrap gap-2">
                    {methodLabels.map(([value, label]) => (
                      <ChoiceChip key={value} label={label} selected={form.paymentMethod === value} onPress={() => change('paymentMethod', value)} />
                    ))}
                  </View>
                  {draft.session.mode === 'cloud' ? (
                    <Pressable testID="payment-take-cheque" accessibilityRole="link" disabled={locked} hitSlop={8} className="self-start py-1"
                      onPress={() => router.push(takeChequeRoute(id, form))}>
                      <Text className="font-sans-semibold text-sm text-primary">Paid by cheque? Take a cheque</Text>
                    </Pressable>
                  ) : (
                    <Text className="text-[13px] text-muted-foreground">Cheques are recorded on the shop PC.</Text>
                  )}
                  {chooseDate ? (
                    <View className="flex-row">
                      <DateField testID="payment-date" label="Date" value={form.paymentDate} disabled={locked} onChange={(value) => change('paymentDate', value)} />
                    </View>
                  ) : (
                    <Text testID="payment-date-today" className="text-[13px] text-muted-foreground">Dated today on the shop PC</Text>
                  )}
                  {more || form.reference || form.notes ? (
                    <>
                      <AppInput label="Reference" value={form.reference} maxLength={100} editable={!locked} onChangeText={(value) => change('reference', value)} />
                      <AppInput label="Notes" value={form.notes} maxLength={1000} editable={!locked} multiline onChangeText={(value) => change('notes', value)} />
                    </>
                  ) : (
                    <Pressable accessibilityRole="button" onPress={() => setMore(true)} className="h-10 justify-center">
                      <Text className="font-sans-semibold text-sm text-primary">Add reference or notes</Text>
                    </Pressable>
                  )}
                </FormBlock>
              </View>
            </>
          ) : null}
        </ScrollView>
        {form ? (
          <DockedBar>
            {locked ? (
              <PrimaryButton label="Retry original receipt" icon={RotateCcw} loading={draft.mutation.isPending} onPress={submit} />
            ) : (
              <PrimaryButton testID="payment-review" label="Review" icon={ClipboardCheck} disabled={!form.targetId} onPress={review} />
            )}
          </DockedBar>
        ) : null}
      </View>
      {form ? (
        <BottomSheet
          visible={reviewing}
          onClose={() => setReviewing(false)}
          title="Check the receipt"
          footer={
            <>
              <PrimaryButton label="Edit" variant="outline" onPress={() => setReviewing(false)} />
              <PrimaryButton
                testID="payment-confirm"
                label="Confirm"
                tone="success"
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
            <View className="items-center gap-0.5 rounded-2xl bg-muted py-4">
              <Text className="text-xs text-muted-foreground">Amount (USD)</Text>
              <Text className="font-sans-extrabold text-3xl" style={{ fontVariant: ['tabular-nums'] }}>
                {formatMoney(reviewAmount)}
              </Text>
            </View>
            <InfoRows
              rows={[
                ['Customer', name],
                ['Paying for', cleanDescription(form.targetDescription)],
                ['Method', methodLabels.find(([value]) => value === form.paymentMethod)?.[1]],
                ['Date', chooseDate ? displayDate(form.paymentDate) : 'Today (shop PC)'],
                ['Reference', form.reference.trim() || null],
              ]}
            />
            <Text className="text-[13px] text-muted-foreground">{allocationRule(form.targetType)}</Text>
          </View>
        </BottomSheet>
      ) : null}
    </>
  );
}
