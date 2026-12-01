import { useRef, useState } from 'react';
import type React from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { HcApiError } from '../api/hc-client';
import { getCustomer } from '../api/customers-api';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import { OutboxStatus } from '../offline/OutboxStatus';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { useLookup } from '../lookup/useLookup';
import { queryKeys } from '../query/keys';
import { BottomSheet, DockedBar, FormBlock, InfoRows, InlineError, PrimaryButton, ProfileHeader, ProgressRow, RowGroup, displayDate, progressOf } from '../kit';
import { buildCreatePayload, createPrepaid, listPrepaid } from './prepaid';

/**
 * Record a prepaid item for a customer (admin only on the PC). This PC route
 * has no idempotency key, so a reply lost to Wi-Fi leaves the outcome unknown:
 * the form then shows the customer's pending items and requires a check before
 * it can be sent again, instead of silently creating a second item.
 */
export function PrepaidCreateScreen() {
  const { id: customerId = '' } = useLocalSearchParams<{ id: string }>(),
    router = useRouter();
  const { client, key, scope, session } = useLookup();
  const queryClient = useQueryClient();
  const customer = useQuery({ queryKey: key('customer', { id: customerId }), queryFn: () => getCustomer(client, customerId) });
  const [form, setForm] = useState({ itemName: '', fullAmount: '', paymentAmount: '', notes: '' }),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [uncertain, setUncertain] = useState(false),
    [saved, setSaved] = useState<string | null>(null),
    [queued, setQueued] = useState<string | null>(null),
    [reviewing, setReviewing] = useState(false);
  const inFlight = useRef(false);
  const pending = useQuery({
    queryKey: key('prepaid', { customerId, check: true }),
    queryFn: async () => (await listPrepaid(client, { status: 'PENDING', customerId })).items,
    enabled: uncertain,
  });

  if (session.user?.role !== 'ADMIN')
    return <EmptyState title="Administrators only" message="Recording a prepaid item is an administrator action on the PC." />;

  const submit = async () => {
    if (inFlight.current) return;
    setError('');
    let payload;
    try {
      payload = buildCreatePayload(form);
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      if (session.mode === 'cloud') {
        // The action id is the PC's repeat-protection key: it is never created twice.
        const action = await enqueueCloudAction({
          type: 'prepaid.create',
          submissionKey: (await import('expo-crypto')).randomUUID(),
          payload: { customerId, ...payload },
          summary: `Prepaid · ${payload.itemName} · ${customer.data?.name ?? 'Customer'}`,
        });
        setQueued(action.id);
        return;
      }
      await createPrepaid(client, customerId, payload);
      setSaved(payload.itemName);
      await queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    } catch (failure) {
      const known = failure instanceof HcApiError && failure.status !== null && failure.status >= 400 && failure.status < 500;
      setError(failure instanceof Error ? failure.message : 'Could not save.');
      if (!known) setUncertain(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const set = (field: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const done = (body: React.ReactNode) => (
    <>
      <Stack.Screen options={{ title: 'Prepaid item' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4">
          {body}
        </ScrollView>
        <DockedBar>
          <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
        </DockedBar>
      </View>
    </>
  );
  if (queued) return done(<OutboxStatus id={queued} />);
  if (saved)
    return done(
      <View className="items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-6">
        <Text className="font-sans-bold text-base text-emerald-700">Prepaid item saved</Text>
        <Text className="text-center text-sm text-emerald-700" style={{ writingDirection: 'auto' }}>
          {`${saved} · ${customer.data?.name ?? 'customer'}`}
        </Text>
      </View>
    );

  /** Checks the form the same way the save does, then shows the review sheet. */
  const review = () => {
    setError('');
    try {
      buildCreatePayload(form);
      setReviewing(true);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: 'New prepaid item' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}
        >
          {customer.data ? <ProfileHeader name={customer.data.name} meta={customer.data.phone || undefined} /> : null}
          {error ? <InlineError message={error} /> : null}
          {uncertain ? (
            <FormBlock title="Did it save?" hint="The PC did not confirm. Check below first.">
              {pending.data?.length ? (
                <RowGroup>
                  {pending.data.map((row) => (
                    <ProgressRow
                      key={row.id}
                      title={row.itemName}
                      meta={`${formatMoney(row.amountPaid)} of ${formatMoney(row.fullAmount)} · ${displayDate(row.createdAt)}`}
                      progress={progressOf(row.amountPaid, row.fullAmount)}
                      tone="warning"
                    />
                  ))}
                </RowGroup>
              ) : pending.data ? (
                <Text className="text-sm text-muted-foreground">No waiting items for this customer</Text>
              ) : null}
              <View className="flex-row gap-3">
                <PrimaryButton label="Not there: resend" variant="outline" onPress={() => setUncertain(false)} />
                <PrimaryButton label="It is there" onPress={() => setSaved(form.itemName.trim())} />
              </View>
            </FormBlock>
          ) : (
            <>
              <FormBlock title="Item">
                <AppInput label="Item name" value={form.itemName} onChangeText={set('itemName')} maxLength={200} />
              </FormBlock>
              <FormBlock title="Price and deposit" hint="USD">
                <AppInput label="Full price" value={form.fullAmount} onChangeText={set('fullAmount')} keyboardType="decimal-pad" />
                <AppInput label="Paid now" value={form.paymentAmount} onChangeText={set('paymentAmount')} keyboardType="decimal-pad" />
              </FormBlock>
              <FormBlock title="Notes" hint="Optional">
                <AppInput label="Notes" value={form.notes} onChangeText={set('notes')} maxLength={1000} />
              </FormBlock>
            </>
          )}
        </ScrollView>
        {!uncertain ? (
          <DockedBar>
            <PrimaryButton label="Review" icon={ClipboardCheck} onPress={review} />
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet
        visible={reviewing}
        onClose={() => setReviewing(false)}
        title="Check and save"
        footer={
          <>
            <PrimaryButton label="Edit" variant="outline" onPress={() => setReviewing(false)} />
            <PrimaryButton
              label="Save"
              loading={saving}
              onPress={() => {
                setReviewing(false);
                void submit();
              }}
            />
          </>
        }
      >
        <InfoRows
          rows={[
            ['Customer', customer.data?.name],
            ['Item', form.itemName.trim()],
            ['Full price', form.fullAmount ? `$${form.fullAmount}` : null],
            ['Paid now', form.paymentAmount ? `$${form.paymentAmount}` : null],
            ['Notes', form.notes.trim() || null],
          ]}
        />
      </BottomSheet>
    </>
  );
}
