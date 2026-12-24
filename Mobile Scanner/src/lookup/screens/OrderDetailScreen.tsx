import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { RotateCcw, User, Wallet } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { getSalesOrder } from '../../api/sales-orders-api';
import { useLookup } from '../useLookup';
import { Text } from '../../components/ui/text';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import {
  DockedBar,
  EntityRowSkeleton,
  HeroChips,
  InfoRows,
  InlineError,
  MoneyHero,
  PrimaryButton,
  ProductLine,
  RowGroup,
  SectionHeader,
  StatusPill,
  displayDate,
} from '../../kit';
import { canStartReturn, type ReturnableOrder } from '../../returns/return-model';
import { fulfillmentTone, humanStatus, lineDetail, orderLeft, orderPaymentStatus, paymentTone } from '../../sales/order-model';

/**
 * One sales order: who, when and status on top, the total as the hero,
 * the lines as product rows, then payment and delivery facts. One docked
 * action: take payment while money is left, otherwise open the customer.
 */
export function OrderDetailScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    { client, key, session } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const order = useQuery({ queryKey: key('sales-order', { id }), queryFn: () => getSalesOrder(client, id), enabled: session.can('sell') });
  const data = order.data;
  const owing = data ? Number(orderLeft(data)) > 0 : false;
  const payments = (data as { counterPayments?: { id: string; voidedAt: string | null }[] } | undefined)?.counterPayments?.filter((payment) => !payment.voidedAt).length;
  const branch = session.branch.branches.find((b) => b.id === data?.branchId)?.name ?? session.branch.selected?.name;
  const canReturn = session.mode === 'cloud' && data ? canStartReturn(data as unknown as ReturnableOrder) : false;
  const openCustomer = () => data?.customer && router.push({ pathname: '/(tabs)/sell/customer/[id]', params: { id: data.customer.id } });

  return (
    <>
      <Stack.Screen options={{ title: data?.orderNumber ?? 'Order' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={order.isRefetching} onRefresh={() => void order.refetch()} />}
        >
          {order.isError ? <InlineError message={order.error?.message ?? 'Order not loaded'} onRetry={() => void order.refetch()} /> : null}
          {!data && !order.isError ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={3} />
            </View>
          ) : null}
          {data ? (
            <>
              <Pressable
                accessibilityRole={data.customer ? 'button' : 'text'}
                disabled={!data.customer}
                onPress={openCustomer}
                className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-4 active:bg-muted"
              >
                <View className="h-11 w-11 items-center justify-center rounded-full bg-brand-50">
                  <User size={20} color={colors['brand-700']} />
                </View>
                <View className="min-w-0 flex-1 gap-1">
                  <Text numberOfLines={1} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {data.customer?.name ?? 'Walk-in customer'}
                  </Text>
                  <Text className="text-[13px] text-muted-foreground">{[displayDate(data.orderDate), branch].filter(Boolean).join(' · ')}</Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    <StatusPill label={humanStatus(data.fulfillmentStatus)} tone={fulfillmentTone(data.fulfillmentStatus)} />
                    <StatusPill label={humanStatus(orderPaymentStatus(data))} tone={paymentTone(orderPaymentStatus(data))} />
                  </View>
                </View>
              </Pressable>

              <MoneyHero label="Order total" value={formatMoney(data.totalAmount, data.currency)}>
                <HeroChips
                  chips={[
                    { label: `Paid ${formatMoney(data.paidAmount, data.currency)}`, tone: 'success' },
                    ...(owing ? [{ label: `Left ${formatMoney(orderLeft(data), data.currency)}`, tone: 'danger' as const }] : []),
                    ...(payments ? [{ label: payments === 1 ? '1 payment' : `${payments} payments` }] : []),
                  ]}
                />
              </MoneyHero>

              <SectionHeader title={`Items · ${data.items?.length ?? 0}`} />
              <RowGroup>
                {(data.items ?? []).map((item) => (
                  <ProductLine
                    key={item.id}
                    name={item.productNameSnapshot}
                    detail={lineDetail(item.quantity, item.unitPrice, data.currency)}
                    total={formatMoney(item.lineTotalIncVat, data.currency)}
                  />
                ))}
              </RowGroup>
              <InfoRows
                rows={[
                  ['Subtotal ex VAT', formatMoney(data.subtotalExVat, data.currency)],
                  ['VAT', formatMoney(data.vatAmount, data.currency)],
                  ['Delivery', Number(data.deliveryFeeIncVat) ? formatMoney(data.deliveryFeeIncVat, data.currency) : null],
                  ['Total', formatMoney(data.totalAmount, data.currency)],
                ]}
              />

              <SectionHeader title="Payment" />
              <InfoRows
                rows={[
                  ['Paid', formatMoney(data.paidAmount, data.currency)],
                  ['Deposit used', Number(data.depositsApplied ?? 0) > 0 ? formatMoney(data.depositsApplied!, data.currency) : null],
                  ['Left to pay', formatMoney(orderLeft(data), data.currency)],
                  ['Settlement', humanStatus(data.settlement)],
                ]}
              />

              {data.deliveryDate || data.deliveryAddressSnapshot || data.deliveryNotes || data.notes ? (
                <>
                  <SectionHeader title="Delivery and notes" />
                  <InfoRows
                    rows={[
                      ['Delivery', data.deliveryDate ? displayDate(data.deliveryDate) : null],
                      ['Address', data.deliveryAddressSnapshot],
                      ['Delivery notes', data.deliveryNotes],
                      ['Notes', data.notes],
                    ]}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </ScrollView>
        {data?.customer ? (
          <DockedBar>
            {owing && session.can('payments.create') ? (
              <PrimaryButton
                label="New receipt"
                icon={Wallet}
                tone="success"
                onPress={() => router.push({ pathname: '/(tabs)/sell/collect/[id]', params: { id: data.customer!.id } })}
              />
            ) : (
              <PrimaryButton label="Open customer" icon={User} variant="outline" onPress={openCustomer} />
            )}
            {canReturn ? (
              <PrimaryButton
                testID="order-return"
                label="Return items"
                icon={RotateCcw}
                variant="outline"
                onPress={() => router.push({ pathname: '/(tabs)/home/return-new', params: { orderId: data.id } })}
              />
            ) : null}
          </DockedBar>
        ) : null}
      </View>
    </>
  );
}
