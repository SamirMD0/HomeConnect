import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Repeat } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { useLookup } from '../lookup/useLookup';
import { DateField } from '../kit/DateField';
import { humanLabel } from '../lookup/filters';
import { queryKeys } from '../query/keys';
import {
  BottomSheet,
  ChoiceChip,
  DockedBar,
  EntityRowSkeleton,
  HeroChips,
  InfoRows,
  InlineError,
  MoneyHero,
  PrimaryButton,
  ProfileHeader,
  SectionHeader,
  Timeline,
  displayDate,
  progressOf,
} from '../kit';
import { ProgressBar } from './PrepaidProgress';
import { buildConvertPayload, buildDeliverPayload, convertPrepaid, deliverPrepaid, getPrepaid, statusLabels } from './prepaid';
import { prepaidTone } from './prepaid-view';

type Action = 'none' | 'deliver' | 'convert';

/**
 * One prepaid item: customer, the price hero with the deposit paid as a bar,
 * its payments as a timeline. Administrators deliver it, or deliver and
 * convert the remainder, from sheets opened by the docked buttons.
 */
export function PrepaidDetailScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { client, key, scope, session } = useLookup();
  const router = useRouter();
  const queryClient = useQueryClient();
  const item = useQuery({ queryKey: key('prepaid-item', { id }), queryFn: () => getPrepaid(client, id), enabled: Boolean(id) });
  const [action, setAction] = useState<Action>('none'),
    [saving, setSaving] = useState(false),
    [banner, setBanner] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null),
    [dueDate, setDueDate] = useState(''),
    [notes, setNotes] = useState(''),
    [mode, setMode] = useState<'DEBT' | 'INSTALLMENT'>('DEBT'),
    [count, setCount] = useState('6'),
    [frequency, setFrequency] = useState<'MONTHLY' | 'WEEKLY'>('MONTHLY');

  const data = item.data;
  const admin = session.user?.role === 'ADMIN';

  const run = async (send: () => Promise<unknown>, done: string) => {
    setSaving(true);
    setBanner(null);
    try {
      await send();
      setBanner({ tone: 'success', text: done });
      setAction('none');
      await queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    } catch (error) {
      // A repeat after a lost reply is refused by the PC (item no longer pending),
      // so a retry can never deliver twice; the refreshed status shows the outcome.
      setBanner({ tone: 'danger', text: error instanceof Error ? error.message : 'Could not save.' });
      void item.refetch();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Prepaid item' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={item.isRefetching} onRefresh={() => void item.refetch()} />}
        >
          {item.isError ? <InlineError message={item.error?.message ?? 'Item not loaded'} onRetry={() => void item.refetch()} /> : null}
          {banner ? (
            banner.tone === 'danger' ? (
              <InlineError message={banner.text} />
            ) : (
              <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <Text className="text-sm text-emerald-700">{banner.text}</Text>
              </View>
            )
          ) : null}
          {!data && !item.isError ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={3} />
            </View>
          ) : null}
          {data ? (
            <>
              <ProfileHeader
                name={data.customer.name}
                meta={data.itemName}
                chips={[{ label: statusLabels[data.status], tone: prepaidTone(data.status) }]}
              />
              <MoneyHero label="Item price" value={formatMoney(data.fullAmount)} onPress={() => router.push({ pathname: '/(tabs)/sell/customer/[id]', params: { id: data.customer.id } })}>
                <ProgressBar progress={progressOf(data.amountPaid, data.fullAmount)} tone={data.isFullyPaid ? 'success' : 'warning'} />
                <HeroChips
                  chips={[
                    { label: `Paid ${formatMoney(data.amountPaid)}`, tone: 'success' },
                    ...(data.isFullyPaid ? [] : [{ label: `Left ${formatMoney(data.remainingToCollect)}`, tone: 'warning' as const }]),
                  ]}
                />
              </MoneyHero>

              <SectionHeader title={`Payments · ${data.payments.length}`} />
              <Timeline
                empty="No payments yet"
                entries={data.payments.map((payment) => ({
                  id: payment.id,
                  date: payment.paymentDate.slice(0, 10),
                  title: payment.isVoided ? 'Voided payment' : 'Deposit',
                  meta: [humanLabel(payment.paymentMethod), payment.reference].filter(Boolean).join(' · '),
                  amount: formatMoney(payment.amount),
                  direction: payment.isVoided ? 'none' : 'in',
                }))}
              />

              <InfoRows
                rows={[
                  ['Created', displayDate(data.createdAt)],
                  ['Delivered', data.deliveredAt ? displayDate(data.deliveredAt) : null],
                  ['Notes', data.notes],
                  ['Delivery notes', data.deliveryNotes],
                ]}
              />
              {data.status === 'DELIVERED' ? <Text className="text-[13px] text-muted-foreground">Undo a delivery on the PC</Text> : null}
            </>
          ) : null}
        </ScrollView>

        {data && admin && data.status === 'PENDING' ? (
          <DockedBar>
            {!data.isFullyPaid ? <PrimaryButton label="Convert" icon={Repeat} variant="outline" onPress={() => setAction('convert')} /> : null}
            <PrimaryButton label="Deliver" icon={PackageCheck} onPress={() => setAction('deliver')} />
          </DockedBar>
        ) : null}
      </View>

      {data ? (
        <>
          <BottomSheet
            visible={action === 'deliver'}
            onClose={() => setAction('none')}
            title="Mark as delivered"
            footer={
              <>
                <PrimaryButton label="Cancel" variant="outline" onPress={() => setAction('none')} />
                <PrimaryButton
                  label="Confirm"
                  loading={saving}
                  onPress={() => {
                    try {
                      const payload = buildDeliverPayload(data, { remainderDueDate: dueDate, deliveryNotes: notes });
                      void run(() => deliverPrepaid(client, data, payload), 'Marked as delivered.');
                    } catch (error) {
                      setBanner({ tone: 'danger', text: (error as Error).message });
                      setAction('none');
                    }
                  }}
                />
              </>
            }
          >
            <View className="gap-3">
              {!data.isFullyPaid ? (
                <View className="flex-row">
                  <DateField label="Remainder due" value={dueDate} onChange={setDueDate} optional quick="future" />
                </View>
              ) : null}
              <AppInput label="Delivery notes (optional)" value={notes} onChangeText={setNotes} maxLength={1000} />
            </View>
          </BottomSheet>

          <BottomSheet
            visible={action === 'convert'}
            onClose={() => setAction('none')}
            title="Deliver and convert"
            footer={
              <>
                <PrimaryButton label="Cancel" variant="outline" onPress={() => setAction('none')} />
                <PrimaryButton
                  label="Confirm"
                  loading={saving}
                  onPress={() => {
                    try {
                      const payload = buildConvertPayload(data, { mode, date: dueDate, installmentCount: count, frequency });
                      void run(() => convertPrepaid(client, data, payload), 'Delivered, and the remainder was converted.');
                    } catch (error) {
                      setBanner({ tone: 'danger', text: (error as Error).message });
                      setAction('none');
                    }
                  }}
                />
              </>
            }
          >
            <View className="gap-3">
              <Text className="text-[13px] text-muted-foreground">{`Remainder ${formatMoney(data.remainingToCollect)} becomes`}</Text>
              <View className="flex-row gap-2">
                <ChoiceChip label="A debt" selected={mode === 'DEBT'} onPress={() => setMode('DEBT')} />
                <ChoiceChip label="Installments" selected={mode === 'INSTALLMENT'} onPress={() => setMode('INSTALLMENT')} />
              </View>
              <View className="flex-row">
                <DateField label={mode === 'DEBT' ? 'Due date' : 'First installment'} value={dueDate} onChange={setDueDate} quick="future" />
              </View>
              {mode === 'INSTALLMENT' ? (
                <>
                  <AppInput label="Number of installments" value={count} onChangeText={setCount} keyboardType="number-pad" />
                  <View className="flex-row gap-2">
                    <ChoiceChip label="Monthly" selected={frequency === 'MONTHLY'} onPress={() => setFrequency('MONTHLY')} />
                    <ChoiceChip label="Weekly" selected={frequency === 'WEEKLY'} onPress={() => setFrequency('WEEKLY')} />
                  </View>
                </>
              ) : null}
            </View>
          </BottomSheet>
        </>
      ) : null}
    </>
  );
}
