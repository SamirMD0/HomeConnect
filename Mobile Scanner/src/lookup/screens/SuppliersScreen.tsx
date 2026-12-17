import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { FlatList, RefreshControl, View } from 'react-native';
import { BarChart3, Camera, CloudUpload, FileText, Inbox, MoreHorizontal, Phone, Wallet } from 'lucide-react-native';
import type { SupplierRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import { REPORT_CATALOG } from '@shared/report-catalog';
import { listSupplierLookup } from '../../api/supplier-lookup-api';
import { getDashboard, type DashboardFilters } from '../../api/dashboard-api';
import { getReport } from '../../api/reports-api';
import { backendBaseUrl } from '../../api/hc-client';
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
import { useOutbox } from '../../offline/useOutbox';
import { queryKeys } from '../../query/keys';
import { receiptQueue } from '../../services/receipt-queue';
import { countUnlinkedBills } from '../../suppliers/bills-inbox';
import {
  EntityRow,
  EntityRowSkeleton,
  FilterSheet,
  InlineError,
  KpiStrip,
  QuickActionSheet,
  StatusChips,
  activeFilterCount,
  type Kpi,
  type QuickAction,
} from '../../kit';
import { chipQuery, sortParams, supplierChips, supplierRow, supplierSortOptions, type SupplierChip } from '../../suppliers/supplier-model';
import { openContact } from './CustomersScreen';
import { reportName } from '../../reports/reports-hub';
import { useFeature } from '../../navigation/useFeature';

const sortDefault = { sort: 'name' };
// Same filters as Home's default so the dashboard answer is shared. The
// suppliers figure is today's balance, whatever the period.
const dashboardFilters: DashboardFilters = { range: 'today', includeArchived: false };
const paidReport = REPORT_CATALOG.find((report) => report.id === 'suppliers-paid')!;

/**
 * Suppliers. As the tab it is the hub: KPI strip (we owe, paid this month,
 * unsent bills), Archived chip, sort sheet, balance rows, Pay supplier button
 * and a ⋯ menu. With `statement` it is a plain picker for statements.
 */
export function SuppliersScreen({ statement = false }: { statement?: boolean }) {
  const { client, key, session } = useLookup(),
    router = useRouter(),
    available = useFeature(),
    colors = useColors();
  const cloud = session.mode === 'cloud';
  const hub = !statement;
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search),
    [chip, setChip] = useState<SupplierChip>('all'),
    [sort, setSort] = useState(sortDefault),
    [sheet, setSheet] = useState(false),
    [menu, setMenu] = useState(false);
  const options = hub ? { ...chipQuery(chip), ...sortParams(sort.sort) } : {};
  const suppliers = useLookupPages(
    key('suppliers', { search: term, ...options }),
    (page) => listSupplierLookup(client, term, page, options),
    session.can('suppliers.read')
  );
  const items = suppliers.data?.pages.flatMap((page) => page.items) ?? [];

  const dashboard = useQuery({
    queryKey: key('dashboard', dashboardFilters),
    queryFn: () => getDashboard(client, dashboardFilters),
    enabled: hub,
  });
  const owed = dashboard.data && !dashboard.data.cloudMissing ? dashboard.data.data.kpis.find((kpi) => kpi.key === 'owedToSuppliers') : undefined;
  const canReports = session.can('reports.read');
  const paid = useQuery({
    queryKey: key('report', { id: 'suppliers-paid', period: 'thisMonth', hub: true }),
    queryFn: async () => (await getReport(client, paidReport, { period: 'thisMonth' })).summary ?? {},
    enabled: hub && canReports,
    staleTime: 5 * 60_000,
  });
  const capture = session.can('supplierBills.capture');
  const pending = useQuery({
    queryKey: queryKeys.pendingBills({
      server: session.connection ? backendBaseUrl(session.connection) : '',
      userId: session.user?.id ?? '',
      branchId: session.branch.selected?.id ?? '',
    }),
    queryFn: () => receiptQueue().listPending(),
    enabled: hub && !cloud,
    refetchInterval: 3000,
  });
  const outbox = useOutbox(false, hub && cloud);
  const inbox = useQuery({
    queryKey: key('bills-inbox-count'),
    queryFn: () => countUnlinkedBills(client),
    enabled: hub && session.can('suppliers.read'),
  });
  const unsent = cloud ? outbox.count : (pending.data?.length ?? 0);

  const quickActions = useSupplierQuickActions();
  const menuActions: QuickAction[] = [
    ...(capture ? [{ label: 'Bill photo', icon: Camera, onPress: () => router.push('/(tabs)/suppliers/bill') }] : []),
    {
      label: inbox.data ? `Bills inbox · ${inbox.data}` : 'Bills inbox',
      icon: Inbox,
      onPress: () => router.push('/(tabs)/suppliers/inbox'),
    },
    {
      label: cloud ? 'Sent to the PC' : 'Pending bills',
      icon: CloudUpload,
      onPress: () => router.push('/(tabs)/suppliers/pending-bills'),
    },
    ...(session.can('supplierInvoices.write') && available('supplierInvoice')
      ? [{ label: 'Supplier invoice', icon: FileText, onPress: () => router.push('/(tabs)/suppliers/invoice') }]
      : []),
    ...(canReports
      ? (['suppliers-paid', 'suppliers-not-paid'] as const).map((id) => ({
          label: reportName(id),
          icon: BarChart3,
          tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id } }),
        }))
      : []),
  ];

  const kpis: Kpi[] = [
    ...(dashboard.isError || dashboard.data?.cloudMissing
      ? []
      : [
          {
            key: 'owed',
            label: 'We owe',
            value: owed ? formatMoney(String(owed.value)) : undefined,
            tone: 'warning' as const,
            // A figure only: the PC has no "we owe" filter, and sorting lives in the Sort sheet.
          },
        ]),
    ...(canReports && !paid.isError
      ? [
          {
            key: 'paid',
            label: 'Paid this month',
            value: paid.data ? formatMoney(String((paid.data as Record<string, unknown>).paid ?? '0.00')) : undefined,
            tone: 'success' as const,
            onPress: () => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id: 'suppliers-paid' } }),
          },
        ]
      : []),
    // The phone's own bill queue: hidden when it can't be read (no device storage).
    ...((capture && !pending.isError) || cloud
      ? [
          {
            key: 'unsent',
            label: cloud ? 'Sent to PC' : 'Unsent bills',
            value: cloud || pending.data ? String(unsent) : undefined,
            tone: unsent ? ('danger' as const) : undefined,
            onPress: () => router.push('/(tabs)/suppliers/pending-bills'),
          },
        ]
      : []),
  ];

  const header = (
    <View className="gap-3 pb-3">
      {hub ? (
        <>
          <View className="flex-row items-center justify-between">
            <Text accessibilityRole="header" className="font-sans-bold text-2xl">
              Suppliers
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More supplier actions"
              onPress={() => setMenu(true)}
              className="h-11 w-11 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
            >
              <MoreHorizontal size={20} color={colors.foreground} />
            </Pressable>
          </View>
          {kpis.length ? <KpiStrip testID="supplier-kpis" items={kpis} /> : null}
          <StatusChips<SupplierChip>
            chips={supplierChips}
            value={chip}
            onChange={setChip}
            onFilter={() => setSheet(true)}
            activeFilters={activeFilterCount(sort, sortDefault)}
          />
        </>
      ) : null}
      <SearchBar label="Search suppliers" placeholder="Name, company or phone" value={search} onChangeText={setSearch} />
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
          const row = supplierRow(item);
          return (
            <View
              className={cn(
                'overflow-hidden border-x border-border bg-card',
                index === 0 ? 'rounded-t-2xl border-t' : 'border-t',
                index === items.length - 1 && 'rounded-b-2xl border-b'
              )}
            >
              <EntityRow
                testID={`supplier-${item.id}`}
                name={item.name}
                meta={row.meta}
                amount={row.amount}
                amountTone={row.amountTone}
                pill={row.pill}
                actions={hub ? quickActions(item) : undefined}
                onPress={() =>
                  router.push({
                    pathname: statement && available('statement') ? '/(tabs)/suppliers/detail/[id]/statement' : '/(tabs)/suppliers/detail/[id]',
                    params: { id: item.id },
                  })
                }
              />
            </View>
          );
        }}
        ListEmptyComponent={
          suppliers.isPending ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={5} />
            </View>
          ) : suppliers.isError ? (
            <InlineError message={suppliers.error?.message ?? 'Suppliers not loaded'} onRetry={() => void suppliers.refetch()} />
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">
              {term || chip !== 'all' ? 'No suppliers match' : 'No suppliers yet'}
            </Text>
          )
        }
        ListFooterComponent={
          suppliers.isFetchNextPageError ? (
            <View className="pt-3">
              <InlineError message="More not loaded" onRetry={() => void suppliers.fetchNextPage()} />
            </View>
          ) : suppliers.isFetchingNextPage ? (
            <View className="pt-3">
              <EntityRowSkeleton count={1} />
            </View>
          ) : null
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (suppliers.hasNextPage && !suppliers.isFetchingNextPage) void suppliers.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={suppliers.isRefetching && !suppliers.isFetchingNextPage}
            tintColor={colors.primary}
            onRefresh={() =>
              void (async () => {
                if (cloudMode()) await refreshFromUser();
                await Promise.all([
                  suppliers.refetch(),
                  hub ? dashboard.refetch() : undefined,
                  hub && canReports ? paid.refetch() : undefined,
                  hub ? inbox.refetch() : undefined,
                ]);
              })()
            }
          />
        }
      />
      {hub && session.can('supplierPayments.write') ? (
        <Pressable
          testID="pay-supplier"
          accessibilityRole="button"
          accessibilityLabel="Pay supplier"
          onPress={() => router.push('/(tabs)/suppliers/payment')}
          // Explicit offsets: the bottom-*/right-* classes did not reach this view on web.
          style={{ position: 'absolute', right: 16, bottom: 20 }}
          className="h-14 flex-row items-center gap-2 rounded-full bg-primary px-5 shadow-lg active:bg-brand-700"
        >
          <Wallet size={20} color={colors['primary-foreground']} />
          <Text className="font-sans-bold text-base text-primary-foreground">Pay supplier</Text>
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
            sections={[{ key: 'sort', title: 'Sort by', options: supplierSortOptions }]}
          />
          <QuickActionSheet visible={menu} onClose={() => setMenu(false)} title="Suppliers" actions={menuActions} />
        </>
      ) : null}
    </View>
  );
}

/** Long-press actions for a supplier row: Pay, Bill photo, Call, Statement. */
export function useSupplierQuickActions() {
  const { session } = useLookup(),
    router = useRouter(),
    available = useFeature();
  return (supplier: Pick<SupplierRead, 'id' | 'phone'>): QuickAction[] => [
    ...(session.can('supplierPayments.write')
      ? [{ label: 'Pay supplier', icon: Wallet, tone: 'success' as const, onPress: () => router.push({ pathname: '/(tabs)/suppliers/payment', params: { supplierId: supplier.id } }) }]
      : []),
    ...(session.can('supplierBills.capture')
      ? [{ label: 'Bill photo', icon: Camera, onPress: () => router.push({ pathname: '/(tabs)/suppliers/bill', params: { supplierId: supplier.id } }) }]
      : []),
    ...(supplier.phone ? [{ label: 'Call', icon: Phone, onPress: () => openContact(`tel:+${contactPhone(supplier.phone)}`) }] : []),
    ...(available('statement')
      ? [{
          label: 'Statement',
          icon: FileText,
          tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/suppliers/detail/[id]/statement', params: { id: supplier.id } }),
        }]
      : []),
  ];
}
