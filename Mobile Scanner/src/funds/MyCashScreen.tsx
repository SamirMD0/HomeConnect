import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { ArrowLeftRight, Inbox, Receipt } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { DockedBar, EntityRow, PrimaryButton, RowGroup, SectionHeader } from '../kit';
import { AsOf, CloudOnly, VoucherRow, fundsMoney } from './FundsParts';
import { cashHeld, handoversToDecide, voucherStatus } from './funds-model';
import { useFunds } from './useFunds';

/** My custody cash (the PC's balances), my handovers waiting, my vouchers. */
export function MyCashScreen() {
  return (
    <CloudOnly>
      <MyCash />
    </CloudOnly>
  );
}

function MyCash() {
  const router = useRouter(),
    colors = useColors();
  const funds = useFunds();
  const data = funds.data;
  const held = cashHeld(data?.myCash?.response);
  const pending = data?.myCash?.response.pendingHandovers ?? [];
  const canExpense = Boolean(data?.myCash?.response.canRecordExpense);
  const toDecide = handoversToDecide(data?.myCash, data?.summary).list;
  const waiting = Math.max(data?.summary?.response.pendingHandovers ?? 0, toDecide.length);
  return (
    <>
      <Stack.Screen options={{ title: 'My cash' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-5 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
        >
          <View className="gap-2">
            <View className="flex-row gap-3">
              {held.map(({ currency, balance, box }) => (
                <View key={currency} testID={`my-cash-${currency}`} className="flex-1 gap-1 rounded-2xl border border-border bg-card px-4 py-4">
                  <Text className="text-xs font-sans-semibold uppercase text-muted-foreground">{currency}</Text>
                  <Text className="font-sans-bold text-2xl text-foreground">{fundsMoney(balance, currency)}</Text>
                  {box && box.reservedAmount !== '0.00' ? (
                    <Text className="text-xs text-amber-700">{`${fundsMoney(box.reservedAmount, currency)} in handover`}</Text>
                  ) : null}
                </View>
              ))}
            </View>
            <AsOf at={data?.myCash?.updatedAt} />
          </View>

          {funds.isAdmin || toDecide.length ? (
            <RowGroup>
              <EntityRow
                icon={Inbox}
                name="Handovers waiting"
                meta={data?.summary || data?.myCash ? undefined : 'Waiting for the shop PC'}
                pill={waiting ? { label: String(waiting), tone: 'warning' } : undefined}
                onPress={() => router.push('/(tabs)/home/handovers-waiting')}
              />
            </RowGroup>
          ) : null}

          {pending.length ? (
            <View className="gap-2.5">
              <SectionHeader title="Handed over, not confirmed yet" />
              <RowGroup>
                {pending.map((handover) => (
                  <EntityRow
                    key={handover.id}
                    icon={ArrowLeftRight}
                    name={handover.toBoxName ?? 'Branch box'}
                    meta={handover.number}
                    amount={fundsMoney(handover.amount, handover.currency)}
                    pill={voucherStatus(handover.status)}
                  />
                ))}
              </RowGroup>
            </View>
          ) : null}

          <View className="gap-2.5">
            <SectionHeader title="My vouchers" />
            {data?.vouchers.length ? (
              <RowGroup>
                {data.vouchers.map((voucher) => (
                  <VoucherRow key={voucher.id} voucher={voucher} />
                ))}
              </RowGroup>
            ) : (
              <Text className="text-sm text-muted-foreground">{data ? 'No vouchers in the last 30 days' : ' '}</Text>
            )}
          </View>
        </ScrollView>
        <DockedBar>
          {canExpense ? (
            <PrimaryButton label="Expense" icon={Receipt} variant="outline" onPress={() => router.push('/(tabs)/home/expense')} />
          ) : null}
          <PrimaryButton testID="hand-over" label="Hand over" icon={ArrowLeftRight} onPress={() => router.push('/(tabs)/home/handover')} />
        </DockedBar>
      </View>
    </>
  );
}

/** Home tile: the USD and LBP I hold, opening My cash. */
export function MyCashTile({ hidden, hide }: { hidden: boolean; hide: string }) {
  const router = useRouter();
  const funds = useFunds();
  if (!funds.enabled) return null;
  const held = cashHeld(funds.data?.myCash?.response);
  return (
    <View className="gap-1.5">
      <RowGroup>
        <EntityRow
          testID="home-my-cash"
          icon={ArrowLeftRight}
          name="My cash"
          meta={held.map(({ currency, balance }) => (hidden ? `${currency} ${hide}` : fundsMoney(balance, currency))).join(' · ')}
          onPress={() => router.push('/(tabs)/home/my-cash')}
        />
      </RowGroup>
      <AsOf at={funds.data?.myCash?.updatedAt} />
    </View>
  );
}
