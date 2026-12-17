import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { notificationsApi, type ActivityFilter } from './notifications.api';

export const NOTIFICATIONS_KEY = ['notifications'] as const;

/** My notifications. Polled (the local PC only): a phone's payment lands here within seconds of the worker applying it. */
export function useNotifications(open: boolean) {
  return useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'list'],
    queryFn: notificationsApi.list,
    refetchInterval: open ? 10_000 : 20_000,
    staleTime: 5_000,
    retry: false,
  });
}

export function useActivity(type: ActivityFilter, enabled: boolean) {
  return useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'activity', type],
    queryFn: () => notificationsApi.activity(type),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
    staleTime: 10_000,
    retry: false,
  });
}

export function useNotificationActions() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  return {
    markRead: useMutation({ mutationFn: notificationsApi.markRead, onSuccess: done }),
    markAllRead: useMutation({ mutationFn: notificationsApi.markAllRead, onSuccess: done }),
  };
}

/** Screens whose figures move when money or a repair moves: refreshed when the shop changes elsewhere. */
export const SHOP_CHANGE_ROOTS = [
  'customer', 'customers', 'customer-activity', 'customer-statement', 'receivables', 'financial-ledger', 'debts', 'installment-plans',
  'treasury', 'suppliers', 'supplier-ledger', 'supplier-purchases', 'sales-orders', 'dashboard', 'service-jobs', 'print-jobs', 'sales-returns', 'stock-transfers',
] as const;

export function refreshShopFigures(client: QueryClient) {
  return Promise.all(SHOP_CHANGE_ROOTS.map((root) => client.invalidateQueries({ queryKey: [root] })));
}

/**
 * A phone's payment or repair is applied on the PC by the sync worker, not by this
 * window, so nothing here would refetch. Watch the newest activity and the newest
 * notification; when either moves, refresh the balances and boxes this window shows.
 * One small local request every 20 s.
 */
export function useShopChangeWatcher(latestNotificationId: string | undefined) {
  const client = useQueryClient();
  const latest = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'activity-head'],
    queryFn: () => notificationsApi.activity('all', 3),
    refetchInterval: 20_000,
    retry: false,
  });
  const head = `${latest.data?.map((item) => item.id).join(',') ?? ''}|${latestNotificationId ?? ''}`;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!latest.data) return;
    if (seen.current !== null && seen.current !== head) void refreshShopFigures(client);
    seen.current = head;
  }, [client, head, latest.data]);
}
