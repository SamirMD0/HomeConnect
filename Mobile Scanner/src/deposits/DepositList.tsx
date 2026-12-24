import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { PiggyBank } from 'lucide-react-native';
import type { DepositFilter, DepositRow } from '@shared/deposits';
import { formatMoney } from '@shared/money-format';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { EntityRow, EntityRowSkeleton, InlineError, KpiStrip, PrimaryButton, RowGroup, StatusChips } from '../kit';
import { useDebouncedSearch } from '../lookup/FilterControls';
import { useLookup } from '../lookup/useLookup';
import { SentRows } from '../offline/SentRows';
import { useOutbox } from '../offline/useOutbox';
import type { DepositActionType } from './deposit-actions';
import { busyDeposits, depositView } from './deposit-model';
import { listDeposits } from './deposit-reads';
import { DepositSheet } from './DepositSheets';

const FILTERS: { value: DepositFilter; label: string }[] = [
  { value: 'HELD', label: 'Held' }, { value: 'USED', label: 'Used' }, { value: 'REFUNDED', label: 'Refunded' }, { value: 'ALL', label: 'All' },
];
const ACTIONS: DepositActionType[] = ['deposit.create', 'deposit.use', 'deposit.release', 'deposit.cancel', 'deposit.cancel_old'];

/** Deposits, newest first. On a customer's page: all of theirs, without the totals, search and filters. */
export function DepositList({ customerId }: { customerId?: string }) {
  const { client, key, session } = useLookup();
  const [search, setSearch] = useState(''), term = useDebouncedSearch(search);
  const [filter, setFilter] = useState<DepositFilter>('HELD');
  const [open, setOpen] = useState<DepositRow | null>(null);
  const status = customerId ? 'ALL' : filter;
  const outbox = useOutbox(false, session.mode === 'cloud');
  const busy = busyDeposits(outbox.data ?? []);
  const deposits = useInfiniteQuery({
    queryKey: key('deposits', { status, search: term, customerId }),
    queryFn: ({ pageParam }) => listDeposits(client, { status, page: pageParam, ...(term ? { search: term } : {}), ...(customerId ? { customerId } : {}) }),
    initialPageParam: 1,
    getNextPageParam: ({ pagination }) => (pagination.page < pagination.totalPages ? pagination.page + 1 : undefined),
  });
  const rows = deposits.data?.pages.flatMap((page) => page.items) ?? [];
  // The open sheet follows the list, so it never shows figures older than the row behind it.
  const shown = open && (rows.find((row) => row.id === open.id) ?? open);
  const summary = deposits.data?.pages[0]?.summary;
  const held = (currency: 'USD' | 'LBP') => (summary ? formatMoney(summary.held[currency], currency) : undefined);

  return (
    <View className="gap-3">
      {customerId ? null : (
        <>
          <KpiStrip items={[
            { key: 'usd', label: summary ? `Held · ${summary.count}` : 'Held', value: held('USD') },
            ...(Number(summary?.held.LBP ?? 0) > 0 ? [{ key: 'lbp', label: 'Held LBP', value: held('LBP') }] : []),
          ]} />
          <SearchBar label="Search deposits" placeholder="Customer, phone or invoice" value={search} onChangeText={setSearch} />
          <StatusChips<DepositFilter> chips={FILTERS} value={filter} onChange={setFilter} />
        </>
      )}
      <SentRows stacked type={ACTIONS} match={(payload) => !customerId || payload.customerId === customerId} />
      {deposits.isError && !rows.length ? (
        <InlineError message={deposits.error.message || 'Deposits not loaded'} onRetry={() => void deposits.refetch()} />
      ) : deposits.isPending ? (
        <RowGroup><EntityRowSkeleton count={4} /></RowGroup>
      ) : rows.length === 0 ? (
        <Text className="py-8 text-center text-sm text-muted-foreground">{term || (!customerId && filter !== 'HELD') ? 'No deposits match' : 'No deposits'}</Text>
      ) : (
        <RowGroup>
          {rows.map((row) => {
            const view = depositView(row);
            return <EntityRow stacked icon={customerId ? PiggyBank : undefined} key={row.id} testID={`deposit-${row.id}`} name={customerId ? view.line : view.name} meta={customerId ? undefined : view.line}
              amount={view.amount} pill={view.pill} onPress={() => setOpen(row)} />;
          })}
        </RowGroup>
      )}
      {deposits.hasNextPage ? (
        <PrimaryButton size="compact" variant="outline" label="Show more" loading={deposits.isFetchingNextPage} onPress={() => void deposits.fetchNextPage()} />
      ) : null}
      <DepositSheet row={shown} busy={Boolean(shown && busy.has(shown.id))} onClose={() => setOpen(null)} />
    </View>
  );
}
