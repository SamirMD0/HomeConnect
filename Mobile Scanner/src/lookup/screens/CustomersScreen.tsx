import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Alert, FlatList, Linking, RefreshControl, View } from 'react-native';
import {
  BarChart3,
  FileText,
  MessageCircle,
  MoreHorizontal,
  Phone,
  PiggyBank,
  Receipt,
  ShoppingCart,
  Wallet,
  Users,
} from 'lucide-react-native';
import type { CustomerRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import { listCustomers, type CustomerListSort } from '../../api/customers-api';
import { getReceivablesSummary } from '../../api/receivables-api';
import { useLookup, useLookupPages } from '../useLookup';
import { useDebouncedSearch } from '../FilterControls';
import { contactPhone } from '../filters';
import { SearchBar } from '../../components/SearchBar';
import { Text } from '../../components/ui/text';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import { cn } from '../../lib/utils';
import { cloudMode } from '../../offline/cloud-mode';
import { refreshFromUser } from '../../offline/sync-status';
import {
  EntityRow,
  EntityRowSkeleton,
  FilterSheet,
  InlineError,
  KpiStrip,
  QuickActionSheet,
  StatusChips,
  activeFilterCount,
  type QuickAction,
} from '../../kit';
import { chipQuery, customerRow, hubChips, sortOptions, type HubChip } from '../../customers/customer-model';
import { reportName } from '../../reports/reports-hub';
import { useFeature } from '../../navigation/useFeature';

type Selection = HubChip | 'owing';
const sortDefault = { sort: 'name' };

export function openContact(url: string) {
  void Linking.openURL(url).catch(() =>
    Alert.alert('Could not open contact', 'Use the saved phone number in your phone or messaging app.')
  );
}

/**
 * Customers. As the tab (no `onSelect`) it is the hub: KPI strip, status
 * chips, sort sheet, status-driven rows, New receipt button and a ⋯ menu.
 * With `onSelect` it is a plain picker (orders, payments).
 */
export function CustomersScreen({ onSelect }: { onSelect?: (id: string, name: string) => void }) {
  const { client, key, session } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const cloud = session.mode === 'cloud';
  const hub = !onSelect;
  const available = useFeature();
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search),
    [selection, setSelection] = useState<Selection>('all'),
    [sheet, setSheet] = useState(false),
    [menu, setMenu] = useState(false),
    [sort, setSort] = useState(sortDefault);
  const sortBy = (cloud ? 'name' : sort.sort) as CustomerListSort;
  const query = hub ? chipQuery(selection, cloud) : {};
  const customers = useLookupPages(
    key('customers', { search: term, include: 'financial', ...query, sortBy: hub ? sortBy : 'name' }),
    (page) => listCustomers(client, term, page, { ...query, sortBy: hub ? sortBy : 'name' }),
    session.can('sell')
  );
  const summary = useQuery({
    queryKey: key('receivables-summary'),
    queryFn: () => getReceivablesSummary(client),
    enabled: hub && session.can('sell'),
  });
  const items = customers.data?.pages.flatMap((page) => page.items) ?? [];

  const quickActions = useCustomerQuickActions();
  const menuActions: QuickAction[] = [
    ...(session.can('orders.create')
      ? [{ label: 'New order', icon: ShoppingCart, onPress: () => router.push('/(tabs)/sell/new-order') }]
      : []),
    { label: 'Orders', icon: Receipt, onPress: () => router.push('/(tabs)/sell/orders') },
    ...(available('deposits') ? [{ label: 'Deposits', icon: PiggyBank, onPress: () => router.push('/(tabs)/sell/deposits') }] : []),
    { label: 'Receivables', icon: Users, onPress: () => router.push('/(tabs)/sell/receivables') },
    ...(session.can('reports.read')
      ? (['receivables-aging', 'customers-not-paid', 'customers-paid', 'customer-debts'] as const).map((id) => ({
          label: reportName(id),
          icon: BarChart3,
          tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id } }),
        }))
      : []),
  ];

  const data = summary.data;
  const header = (
    <View className="gap-3 pb-3">
      {hub ? (
        <>
          <View className="flex-row items-center justify-between">
            <Text accessibilityRole="header" className="font-sans-bold text-2xl">
              Customers
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More customer actions"
              onPress={() => setMenu(true)}
              className="h-11 w-11 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
            >
              <MoreHorizontal size={20} color={colors.foreground} />
            </Pressable>
          </View>
          {summary.isError ? null : (
            <KpiStrip
              items={[
                {
                  key: 'owed',
                  label: data ? `Owed · ${data.customersWithBalance}` : 'Owed',
                  value: data ? formatMoney(data.totalOutstanding) : undefined,
                  active: selection === 'owing',
                  onPress: cloud ? undefined : () => setSelection(selection === 'owing' ? 'all' : 'owing'),
                },
                {
                  key: 'overdue',
                  label: data ? `Overdue · ${data.customersOverdue}` : 'Overdue',
                  value: data ? formatMoney(data.totalOverdue) : undefined,
                  tone: 'danger',
                  active: selection === 'late',
                  onPress: cloud ? undefined : () => setSelection(selection === 'late' ? 'all' : 'late'),
                },
              ]}
            />
          )}
          <StatusChips<HubChip>
            chips={hubChips(cloud).map((chip) => ({
              ...chip,
              count: chip.value === 'late' && data ? data.customersOverdue : undefined,
            }))}
            value={selection === 'owing' ? ('' as HubChip) : selection}
            onChange={setSelection}
            onFilter={cloud ? undefined : () => setSheet(true)}
            activeFilters={activeFilterCount(sort, sortDefault)}
          />
        </>
      ) : null}
      <SearchBar label="Search customers" placeholder="Name or phone" value={search} onChangeText={setSearch} />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 pt-4 pb-32"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        ListHeaderComponent={header}
        renderItem={({ item, index }) => {
          const row = customerRow(item);
          return (
            <View
              className={cn(
                'overflow-hidden border-x border-border bg-card',
                index === 0 ? 'rounded-t-2xl border-t' : 'border-t',
                index === items.length - 1 && 'rounded-b-2xl border-b'
              )}
            >
              <EntityRow
                testID={`customer-${item.id}`}
                name={item.name}
                meta={row.meta}
                amount={row.amount}
                amountTone={row.amountTone}
                ring={row.ring}
                pill={row.pill}
                actions={hub ? quickActions(item) : undefined}
                onPress={() =>
                  onSelect
                    ? onSelect(item.id, item.name)
                    : router.push({ pathname: '/(tabs)/sell/customer/[id]', params: { id: item.id } })
                }
              />
            </View>
          );
        }}
        ListEmptyComponent={
          customers.isPending ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={5} />
            </View>
          ) : customers.isError ? (
            <InlineError message={customers.error?.message ?? 'Customers not loaded'} onRetry={() => void customers.refetch()} />
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">
              {term || selection !== 'all' ? 'No customers match' : 'No customers yet'}
            </Text>
          )
        }
        ListFooterComponent={
          customers.isFetchNextPageError ? (
            <View className="pt-3">
              <InlineError message="More not loaded" onRetry={() => void customers.fetchNextPage()} />
            </View>
          ) : customers.isFetchingNextPage ? (
            <View className="pt-3">
              <EntityRowSkeleton count={1} />
            </View>
          ) : null
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (customers.hasNextPage && !customers.isFetchingNextPage) void customers.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={customers.isRefetching && !customers.isFetchingNextPage}
            tintColor={colors.primary}
            onRefresh={() =>
              void (async () => {
                if (cloudMode()) await refreshFromUser();
                await Promise.all([customers.refetch(), hub ? summary.refetch() : undefined]);
              })()
            }
          />
        }
      />
      {hub && available('customerPayment') && session.can('payments.create') ? (
        <Pressable
          testID="take-payment"
          accessibilityRole="button"
          accessibilityLabel="New receipt"
          onPress={() => router.push('/(tabs)/sell/payment')}
          // Explicit offsets: the bottom-*/right-* classes did not reach this view on web.
          style={{ position: 'absolute', right: 16, bottom: 20 }}
          className="h-14 flex-row items-center gap-2 rounded-full bg-primary px-5 shadow-lg active:bg-brand-700"
        >
          <Wallet size={20} color={colors['primary-foreground']} />
          <Text className="font-sans-bold text-base text-primary-foreground">New receipt</Text>
        </Pressable>
      ) : null}
      {hub ? (
        <>
          <FilterSheet
            visible={sheet}
            onClose={() => setSheet(false)}
            title="Sort"
            values={sort}
            defaults={sortDefault}
            onApply={(values) => setSort(values as typeof sortDefault)}
            sections={[{ key: 'sort', title: 'Sort by', options: sortOptions }]}
          />
          <QuickActionSheet visible={menu} onClose={() => setMenu(false)} title="Customers" actions={menuActions} />
        </>
      ) : null}
    </View>
  );
}

/** Long-press actions for a customer row (hub, Receivables): Pay, Call, WhatsApp, Statement. */
export function useCustomerQuickActions() {
  const { session } = useLookup(),
    router = useRouter(),
    available = useFeature();
  return (customer: Pick<CustomerRead, 'id' | 'phone'>): QuickAction[] => [
    ...(session.can('payments.create')
      ? [{ label: 'New receipt', icon: Wallet, tone: 'success' as const, onPress: () => router.push({ pathname: '/(tabs)/sell/collect/[id]', params: { id: customer.id } }) }]
      : []),
    ...(customer.phone
      ? [
          { label: 'Call', icon: Phone, onPress: () => openContact(`tel:+${contactPhone(customer.phone)}`) },
          { label: 'WhatsApp', icon: MessageCircle, onPress: () => openContact(`https://wa.me/${contactPhone(customer.phone)}`) },
        ]
      : []),
    ...(available('statement')
      ? [{
          label: 'Statement',
          icon: FileText,
          tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/sell/customer/[id]/statement', params: { id: customer.id } }),
        }]
      : []),
  ];
}
