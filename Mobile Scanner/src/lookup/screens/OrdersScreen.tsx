import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, RefreshControl, View, useWindowDimensions } from 'react-native';
import { Plus, Receipt } from 'lucide-react-native';
import type { SalesOrderRead } from '@shared/lookup-contracts';
import { getSalesOrderSummary, listSalesOrders, type OrderLookupFilters } from '../../api/sales-orders-api';
import { useQuery } from '@tanstack/react-query';
import { useLookup, useLookupPages } from '../useLookup';
import { RangeFilter, useDebouncedSearch } from '../FilterControls';
import { localDate } from '../filters';
import { monthsBack } from '../../customers/customer-model';
import { SearchBar } from '../../components/SearchBar';
import { Text } from '../../components/ui/text';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import { cn } from '../../lib/utils';
import { cloudMode } from '../../offline/cloud-mode';
import { refreshFromUser } from '../../offline/sync-status';
import {
  BottomSheet,
  ChoiceChip,
  EntityRow,
  EntityRowSkeleton,
  FilterSheet,
  InlineError,
  KpiStrip,
  StatusChips,
  activeFilterCount,
} from '../../kit';
import { CustomersScreen } from './CustomersScreen';
import { orderKpis, orderRow, paymentChips, fulfillmentOptions, type PaymentChip } from '../../sales/order-model';

const sheetDefaults = { fulfillment: '' };

/**
 * Sales orders: payment-status chips and a filter sheet (fulfilment,
 * dates, customer), every filter applied by the PC. The list API sends no
 * totals, so there is no KPI strip (see the Stop B report).
 */
export function OrdersScreen() {
  const { height } = useWindowDimensions();
  const { client, key, session } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const params = useLocalSearchParams<{ customerId?: string; customerName?: string }>();
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search);
  const [payment, setPayment] = useState<PaymentChip>('all'),
    [sheetValues, setSheetValues] = useState(sheetDefaults),
    // Orders are occasional: start with the last 3 months, not just this one.
    [range, setRange] = useState(() => ({ from: monthsBack(localDate(), 2), to: localDate() })),
    [sheet, setSheet] = useState(false),
    [picking, setPicking] = useState(false);
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(
    params.customerId ? { id: params.customerId, name: params.customerName ?? 'Customer' } : null
  );
  const filters: OrderLookupFilters = {
    search: term,
    fulfillmentStatus: sheetValues.fulfillment ? [sheetValues.fulfillment] : undefined,
    paymentStatus: payment === 'all' ? undefined : [payment],
    dateFrom: range.from,
    dateTo: range.to,
    customerId: customer?.id,
  };
  const orders = useLookupPages(key('sales-orders', filters), (page) => listSalesOrders(client, filters, page), session.can('sell'));
  const items = orders.data?.pages.flatMap((page) => page.items) ?? [];
  // KPI tiles from the PC's order summary (same branch scope as the list).
  // The cloud copy has no summary, so the tiles show on shop Wi-Fi only.
  const summary = useQuery({
    queryKey: key('sales-order-summary', { from: range.from, to: range.to }),
    queryFn: () => getSalesOrderSummary(client, { dateFrom: range.from, dateTo: range.to }),
    enabled: session.can('sell') && session.mode !== 'cloud',
  });
  const activeFilters = activeFilterCount(sheetValues, sheetDefaults) + (customer ? 1 : 0);

  return (
    <>
      <Stack.Screen options={{ title: 'Orders' }} />
      <View className="flex-1 bg-background">
        <FlatList<SalesOrderRead>
          data={items}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="px-4 pt-4 pb-28"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          ListHeaderComponent={
            <View className="gap-3 pb-3">
              {summary.data ? (
                <KpiStrip
                  items={orderKpis(summary.data, payment).map((tile) => ({
                    ...tile,
                    onPress: tile.chip ? () => setPayment(payment === tile.chip ? 'all' : tile.chip!) : undefined,
                  }))}
                />
              ) : null}
              <StatusChips<PaymentChip> chips={paymentChips} value={payment} onChange={setPayment} onFilter={() => setSheet(true)} activeFilters={activeFilters} />
              {customer ? (
                <View className="flex-row">
                  <ChoiceChip label={customer.name} selected onRemove={() => setCustomer(null)} />
                </View>
              ) : null}
              <SearchBar label="Search sales orders" placeholder="Order or customer" value={search} onChangeText={setSearch} />
            </View>
          }
          renderItem={({ item, index }) => {
            const row = orderRow(item);
            return (
              <View
                className={cn(
                  'overflow-hidden border-x border-border bg-card',
                  index === 0 ? 'rounded-t-2xl border-t' : 'border-t',
                  index === items.length - 1 && 'rounded-b-2xl border-b'
                )}
              >
                <EntityRow
                  testID={`order-${item.id}`}
                  icon={Receipt}
                  name={row.name}
                  meta={row.meta}
                  amount={row.amount}
                  amountTone={row.amountTone}
                  pill={row.pill}
                  onPress={() => router.push({ pathname: '/(tabs)/sell/order/[id]', params: { id: item.id } })}
                />
              </View>
            );
          }}
          ListEmptyComponent={
            orders.isPending ? (
              <View className="overflow-hidden rounded-2xl border border-border">
                <EntityRowSkeleton count={5} />
              </View>
            ) : orders.isError ? (
              <InlineError message={orders.error?.message ?? 'Orders not loaded'} onRetry={() => void orders.refetch()} />
            ) : (
              <Text className="py-10 text-center text-sm text-muted-foreground">No orders match</Text>
            )
          }
          ListFooterComponent={
            orders.isFetchNextPageError ? (
              <View className="pt-3">
                <InlineError message="More not loaded" onRetry={() => void orders.fetchNextPage()} />
              </View>
            ) : orders.isFetchingNextPage ? (
              <View className="pt-3">
                <EntityRowSkeleton count={1} />
              </View>
            ) : null
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (orders.hasNextPage && !orders.isFetchingNextPage) void orders.fetchNextPage();
          }}
          refreshControl={
            <RefreshControl
              refreshing={orders.isRefetching && !orders.isFetchingNextPage}
              tintColor={colors.primary}
              onRefresh={() =>
                void (async () => {
                  if (cloudMode()) await refreshFromUser();
                  await orders.refetch();
                })()
              }
            />
          }
        />
        {session.can('orders.create') ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New order"
            onPress={() => router.push({ pathname: '/(tabs)/sell/new-order', params: customer ? { customerId: customer.id } : {} })}
            style={{ position: 'absolute', right: 16, bottom: 20 }}
            className="h-14 flex-row items-center gap-2 rounded-full bg-primary px-5 shadow-lg active:bg-brand-700"
          >
            <Plus size={20} color={colors['primary-foreground']} />
            <Text className="font-sans-bold text-base text-primary-foreground">New order</Text>
          </Pressable>
        ) : null}
      </View>
      <FilterSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        values={sheetValues}
        defaults={sheetDefaults}
        onApply={(values) => setSheetValues(values as typeof sheetDefaults)}
        sections={[{ key: 'fulfillment', title: 'Order status', options: fulfillmentOptions }]}
      >
        <View className="gap-2.5">
          <Text className="font-sans-semibold text-sm text-muted-foreground">Dates</Text>
          <RangeFilter value={range} onChange={setRange} />
          <Text className="font-sans-semibold text-sm text-muted-foreground">Customer</Text>
          <View className="flex-row flex-wrap gap-2">
            <ChoiceChip
              label={customer ? customer.name : 'Choose customer'}
              selected={Boolean(customer)}
              onPress={() => {
                setSheet(false);
                setPicking(true);
              }}
            />
            {customer ? <ChoiceChip label="Any customer" selected={false} onPress={() => setCustomer(null)} /> : null}
          </View>
        </View>
      </FilterSheet>
      <BottomSheet visible={picking} onClose={() => setPicking(false)} title="Choose customer" scrollable={false}>
        <View style={{ height: Math.max(240, Math.min(560, height * 0.7)) }}>
          <CustomersScreen
            onSelect={(id, name) => {
              setCustomer({ id, name });
              setPicking(false);
            }}
          />
        </View>
      </BottomSheet>
    </>
  );
}
