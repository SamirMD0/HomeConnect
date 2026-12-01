import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { FlatList, RefreshControl, View } from 'react-native';
import { formatMoney } from '@shared/money-format';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { useDebouncedSearch } from '../lookup/FilterControls';
import { useLookup, useLookupPages } from '../lookup/useLookup';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { EntityRowSkeleton, InlineError, KpiStrip, ProgressRow, StatusChips, progressOf } from '../kit';
import { listPrepaid, statusLabels, type PrepaidList, type PrepaidPurchase, type PrepaidStatusFilter } from './prepaid';
import { prepaidChips, prepaidRow, prepaidTone } from './prepaid-view';

/**
 * Prepaid items across customers: the PC's totals on top, status chips
 * (filtered by the PC), and each item as deposit paid against its price.
 */
export function PrepaidListScreen() {
  const { client, key } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const [status, setStatus] = useState<PrepaidStatusFilter>('PENDING'),
    [search, setSearch] = useState(''),
    term = useDebouncedSearch(search);
  const [summary, setSummary] = useState<PrepaidList['summary'] | null>(null);
  const query = useLookupPages(key('prepaid', { status, term }), async (page) => {
    const data = await listPrepaid(client, { status, search: term, page });
    if (page === 1) setSummary(data.summary);
    return {
      items: data.items,
      nextPage: data.pagination.page < data.pagination.totalPages ? page + 1 : undefined,
    };
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <Stack.Screen options={{ title: 'Prepaid items' }} />
      <FlatList<PrepaidPurchase>
        className="flex-1 bg-background"
        data={items}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 pt-4 pb-28"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        ListHeaderComponent={
          <View className="gap-3 pb-3">
            <KpiStrip
              items={[
                { key: 'collect', label: 'To collect', value: summary ? formatMoney(summary.totalRemainingToCollect) : undefined, tone: 'warning' },
                { key: 'waiting', label: 'Waiting', value: summary ? String(summary.pendingCount) : undefined, active: status === 'PENDING', onPress: () => setStatus('PENDING') },
                { key: 'delivered', label: 'Delivered', value: summary ? String(summary.deliveredCount) : undefined, active: status === 'DELIVERED', onPress: () => setStatus('DELIVERED') },
              ]}
            />
            <StatusChips<PrepaidStatusFilter> chips={prepaidChips} value={status} onChange={setStatus} />
            <SearchBar label="Search prepaid items" placeholder="Customer or item" value={search} onChangeText={setSearch} />
          </View>
        }
        renderItem={({ item, index }) => {
          const row = prepaidRow(item);
          return (
            <View
              className={cn(
                'overflow-hidden border-x border-border bg-card',
                index === 0 ? 'rounded-t-2xl border-t' : 'border-t',
                index === items.length - 1 && 'rounded-b-2xl border-b'
              )}
            >
              <ProgressRow
                testID={`prepaid-${item.id}`}
                title={row.title}
                meta={row.meta}
                amount={row.amount}
                progress={progressOf(item.amountPaid, item.fullAmount)}
                tone={row.tone}
                pill={{ label: statusLabels[item.status], tone: prepaidTone(item.status) }}
                onPress={() => router.push({ pathname: '/(tabs)/sell/prepaid/[id]', params: { id: item.id } })}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          query.isPending ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={4} />
            </View>
          ) : query.isError ? (
            <InlineError message={query.error?.message ?? 'Prepaid items not loaded'} onRetry={() => void query.refetch()} />
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">No prepaid items here</Text>
          )
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        refreshControl={<RefreshControl refreshing={query.isRefetching} tintColor={colors.primary} onRefresh={() => void query.refetch()} />}
      />
    </>
  );
}
