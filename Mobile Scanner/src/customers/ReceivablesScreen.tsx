import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, RefreshControl, View } from 'react-native';
import {
  getReceivablesPage,
  getReceivablesSummary,
  overdueTiers,
  type ReceivableItem,
  type ReceivablesPage,
  type ReceivableSort,
  type ReceivableTier,
} from '../api/receivables-api';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { useDebouncedSearch } from '../lookup/FilterControls';
import { useLookup, useLookupPages } from '../lookup/useLookup';
import { FigureUpdated } from '../offline/figure-ui';
import { cloudMode } from '../offline/cloud-mode';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import {
  EntityRow,
  EntityRowSkeleton,
  FilterSheet,
  InlineError,
  KpiStrip,
  SegmentBar,
  StatusChips,
  activeFilterCount,
} from '../kit';
import { useCustomerQuickActions } from '../lookup/screens/CustomersScreen';
import { receivableKpis, receivableRow, standingFromParam, tiersFor, agingSegments, type Standing } from './receivables-model';

const sortDefault = { sort: 'outstanding' };
const sortOptions: { value: ReceivableSort; label: string }[] = [
  { value: 'outstanding', label: 'Amount owed' },
  { value: 'overdue', label: 'Days overdue' },
  { value: 'name', label: 'Name' },
];

/**
 * Receivables: who owes money, worst first. The aging bar is the PC's own
 * count of customers per standing (Watch ≤30 days late, Late 31–60,
 * Severe 61–90, Critical 90+); tapping a part filters the list on the PC.
 * `?standing=overdue` (Home's "Late customers") still opens it filtered.
 */
export function ReceivablesScreen() {
  const { client, key, session } = useLookup(),
    router = useRouter(),
    colors = useColors(),
    quickActions = useCustomerQuickActions();
  const params = useLocalSearchParams<{ standing?: string }>();
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search),
    [standing, setStanding] = useState<Standing>(standingFromParam(params.standing)),
    [sheet, setSheet] = useState(false),
    [sort, setSort] = useState(sortDefault);
  const filters = { search: term, tiers: tiersFor(standing), sortBy: sort.sort as ReceivableSort };
  const receivables = useLookupPages(key('receivables', filters), (page) => getReceivablesPage(client, filters, page), session.can('sell'));
  const first = receivables.data?.pages[0] as ReceivablesPage | undefined;
  // The tiles always show the whole book (same figure as Home and the hub),
  // never the filtered page's totals.
  const totals = useQuery({ queryKey: key('receivables-summary'), queryFn: () => getReceivablesSummary(client), enabled: session.can('sell') });
  const summary = totals.data;
  const items = receivables.data?.pages.flatMap((page) => page.items) ?? [];
  const tierFocus = overdueTiers.includes(standing as ReceivableTier) ? standing : undefined;

  const header = (
    <View className="gap-3 pb-3">
      <FigureUpdated at={first?.cloudSnapshot?.updatedAt} />
      {summary ? (
        <KpiStrip
          items={receivableKpis(summary, standing).map((tile) => ({
            ...tile,
            onPress: () => setStanding(tile.key === 'owed' ? 'all' : 'overdue'),
          }))}
        />
      ) : session.mode === 'cloud' && !receivables.isPending ? (
        <Text className="text-sm text-muted-foreground">Waiting for the PC</Text>
      ) : null}
      {first?.tierCounts ? (
        <View className="gap-2">
          <Text className="font-sans-semibold text-sm text-muted-foreground">Customers by days late</Text>
          <SegmentBar
            segments={agingSegments(first.tierCounts)}
            active={tierFocus}
            onSelect={(tier) => setStanding((tier as Standing | undefined) ?? 'overdue')}
          />
        </View>
      ) : null}
      <StatusChips<'all' | 'overdue'>
        chips={[
          { value: 'all', label: 'All owing' },
          { value: 'overdue', label: 'Overdue', count: summary?.customersOverdue },
        ]}
        value={standing === 'all' || standing === 'overdue' ? standing : ('' as 'all')}
        onChange={setStanding}
        onFilter={() => setSheet(true)}
        activeFilters={activeFilterCount(sort, sortDefault)}
      />
      <SearchBar label="Search customers" placeholder="Name or phone" value={search} onChangeText={setSearch} />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList<ReceivableItem>
        data={items}
        keyExtractor={(item) => `${item.branchId}:${item.customer.id}`}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 pt-4 pb-28"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        ListHeaderComponent={header}
        renderItem={({ item, index }) => {
          const row = receivableRow(item);
          return (
            <View
              className={cn(
                'overflow-hidden border-x border-border bg-card',
                index === 0 ? 'rounded-t-2xl border-t' : 'border-t',
                index === items.length - 1 && 'rounded-b-2xl border-b'
              )}
            >
              <EntityRow
                testID={`receivable-${item.customer.id}`}
                name={item.customer.name}
                meta={row.meta}
                amount={row.amount}
                amountTone={row.amountTone}
                ring={row.ring}
                pill={row.pill}
                actions={quickActions(item.customer)}
                onPress={() => router.push({ pathname: '/(tabs)/sell/customer/[id]', params: { id: item.customer.id } })}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          receivables.isPending ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={5} />
            </View>
          ) : receivables.isError ? (
            <InlineError message={receivables.error?.message ?? 'Receivables not loaded'} onRetry={() => void receivables.refetch()} />
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">
              {standing === 'all' && !term ? 'No customer owes money' : 'No customers match'}
            </Text>
          )
        }
        ListFooterComponent={
          receivables.isFetchNextPageError ? (
            <View className="pt-3">
              <InlineError message="More not loaded" onRetry={() => void receivables.fetchNextPage()} />
            </View>
          ) : receivables.isFetchingNextPage ? (
            <View className="pt-3">
              <EntityRowSkeleton count={1} />
            </View>
          ) : null
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (receivables.hasNextPage && !receivables.isFetchingNextPage) void receivables.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={receivables.isRefetching && !receivables.isFetchingNextPage}
            tintColor={colors.primary}
            onRefresh={() =>
              void (async () => {
                if (cloudMode()) await refreshFromUser();
                await receivables.refetch();
              })()
            }
          />
        }
      />
      <FilterSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title="Sort"
        values={sort}
        defaults={sortDefault}
        onApply={(values) => setSort(values as typeof sortDefault)}
        sections={[{ key: 'sort', title: 'Sort by', options: sortOptions }]}
      />
    </View>
  );
}
