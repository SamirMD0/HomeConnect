import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedHeaders, requestJson } from '../api/hc-client';
import { useLookup } from '../lookup/useLookup';
import { openLocalDb } from '../offline/expo-db';
import { saveState, stateValue } from '../offline/record-store';
import {
  addRead, mergeActivity, parseReads, readAll, sortNotifications, unreadCount, withReads,
  type ActivityFilter, type ActivityRow, type BellNotification, type LocalReads,
} from './bell-model';

const READS_KEY = 'bell.reads';
const parse = <T,>(json: string): T | null => { try { return JSON.parse(json) as T; } catch { return null; } };

/**
 * The bell's data. Cloud-paired: this phone's copy (the PC sends my notifications
 * and each branch's recent activity as records), read state kept on the phone.
 * Shop Wi-Fi: the PC's own endpoints, read state kept on the PC.
 */
export function useBell(filter: ActivityFilter = 'all', withActivity = false) {
  const { client, key, session } = useLookup();
  const cloud = session.mode === 'cloud';
  const signedIn = Boolean(session.user);
  const notifications = useQuery({
    queryKey: key('bell-notifications', { cloud }),
    enabled: signedIn,
    queryFn: async (): Promise<{ items: BellNotification[]; unread: number }> => {
      if (cloud) {
        const db = await openLocalDb();
        const [rows, reads] = await Promise.all([
          db.query<{ data: string }>("SELECT data FROM records WHERE entity='notification'"),
          stateValue(db, READS_KEY).then(parseReads),
        ]);
        const items = withReads(sortNotifications(rows.map((row) => parse<BellNotification>(row.data)).filter((row): row is BellNotification => Boolean(row?.id))), reads);
        return { items, unread: unreadCount(items) };
      }
      const data = await requestJson<{ items: BellNotification[]; unread: number }>(`${client.baseUrl}/api/v1/notifications?limit=50`, { method: 'GET', headers: authedHeaders(client) });
      return { items: data.items ?? [], unread: data.unread ?? 0 };
    },
    // Local SQLite re-read as the sync stores records; on the Wi-Fi a light PC read.
    refetchInterval: cloud ? 3000 : 30_000,
    retry: false,
  });
  const activity = useQuery({
    queryKey: key('bell-activity', { cloud, filter }),
    enabled: signedIn && withActivity,
    queryFn: async (): Promise<{ items: ActivityRow[]; updatedAt: string | null }> => {
      if (cloud) {
        const db = await openLocalDb();
        const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='activity_feed'");
        const feeds = rows.map((row) => parse<{ items?: ActivityRow[]; updatedAt?: string }>(row.data)).filter((feed): feed is { items?: ActivityRow[]; updatedAt?: string } => Boolean(feed));
        const updatedAt = feeds.reduce<string | null>((max, feed) => (feed.updatedAt && (!max || feed.updatedAt > max) ? feed.updatedAt : max), null);
        return { items: mergeActivity(feeds, filter), updatedAt };
      }
      const query = new URLSearchParams({ limit: '40', ...(filter === 'all' ? {} : { type: filter }) });
      const data = await requestJson<{ meta?: unknown; data?: { items?: (ActivityRow & { route?: string })[] } }>(`${client.baseUrl}/api/v1/dashboard/activity?${query}`, { method: 'GET', headers: authedHeaders(client) });
      return { items: mergeActivity([{ items: (data.data?.items ?? []).map((row) => ({ ...row, amount: row.amount ?? null, currency: row.currency ?? null, route: row.route ?? null })) }], filter), updatedAt: null };
    },
    refetchInterval: cloud ? 3000 : 30_000,
    retry: false,
  });
  return { notifications, activity, cloud };
}

export function useBellActions() {
  const { client, session } = useLookup();
  const queryClient = useQueryClient();
  const cloud = session.mode === 'cloud';
  const done = () => queryClient.invalidateQueries({ predicate: (query) => JSON.stringify(query.queryKey).includes('bell-notifications') });
  const updateReads = async (change: (reads: LocalReads) => LocalReads) => {
    const db = await openLocalDb();
    await saveState(db, READS_KEY, JSON.stringify(change(parseReads(await stateValue(db, READS_KEY)))));
  };
  const markRead = useMutation({
    mutationFn: async (id: string) => {
      if (cloud) return updateReads((reads) => addRead(reads, id));
      await requestJson(`${client.baseUrl}/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', headers: { ...authedHeaders(client), 'Content-Type': 'application/json' }, body: '{}' });
    },
    onSuccess: done,
  });
  const markAllRead = useMutation({
    mutationFn: async (items: BellNotification[]) => {
      if (cloud) return updateReads(() => readAll(items, new Date().toISOString()));
      await requestJson(`${client.baseUrl}/api/v1/notifications/read-all`, { method: 'POST', headers: { ...authedHeaders(client), 'Content-Type': 'application/json' }, body: '{}' });
    },
    onSuccess: done,
  });
  return { markRead, markAllRead };
}
