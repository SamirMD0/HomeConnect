import { useState } from 'react';
import { FONT_SCALE_CAP } from '../components/ui/text';
import { useRouter, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';
import { getReceivablesSummary } from '../api/receivables-api';
import { backendBaseUrl } from '../api/hc-client';
import { Sheet } from '../components/Sheet';
import { useLookup } from '../lookup/useLookup';
import { queryKeys } from '../query/keys';
import { receiptQueue } from '../services/receipt-queue';
import { countUnlinkedBills } from '../suppliers/bills-inbox';
import { theme } from '../theme';
import { IconTile } from './Stats';
import type { Tone } from './Badge';
import { useOutbox } from '../offline/useOutbox';
import { useBell } from '../notifications/useBell';

interface Item {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  title: string;
  count: number;
  href: Href;
}

/**
 * Header bell: one list of things to act on. A red dot shows when any count
 * is above zero. Each source is read with the same rules as its own screen.
 */
export function ActionBell() {
  const router = useRouter();
  const { client, key, session } = useLookup();
  const [open, setOpen] = useState(false);
  const outbox = useOutbox();
  const unread = useBell().notifications.data?.unread ?? 0;
  const canSuppliers = session.can('suppliers.read');
  const canCustomers = session.can('sell');
  const bills = useQuery({
    queryKey: key('bills-unlinked-count'),
    queryFn: () => countUnlinkedBills(client),
    enabled: canSuppliers,
    refetchInterval: 60_000,
  });
  const overdue = useQuery({
    queryKey: key('receivables-summary'),
    queryFn: () => getReceivablesSummary(client),
    enabled: canCustomers,
  });
  const pending = useQuery({
    queryKey: queryKeys.pendingBills({
      server: session.connection ? backendBaseUrl(session.connection) : '',
      userId: session.user?.id ?? '',
      branchId: session.branch.selected?.id ?? '',
    }),
    queryFn: () => receiptQueue().listPending(),
    enabled: session.mode !== 'cloud',
    refetchInterval: 15_000,
  });
  const items: Item[] = [
    {
      key: 'notifications',
      icon: 'notifications-outline',
      tone: 'brand',
      title: 'Notifications',
      count: unread,
      href: '/(tabs)/home/notifications',
    },
    ...(canSuppliers
      ? [
          {
            key: 'bills',
            icon: 'document-attach-outline' as const,
            tone: 'brand' as Tone,
            title: 'Bills to link',
            count: bills.data ?? 0,
            href: '/(tabs)/suppliers/inbox' as Href,
          },
        ]
      : []),
    ...(canCustomers
      ? [
          {
            key: 'overdue',
            icon: 'alert-circle-outline' as const,
            tone: 'danger' as Tone,
            title: 'Overdue customers',
            count: overdue.data?.customersOverdue ?? 0,
            href: '/(tabs)/sell/receivables' as Href,
          },
        ]
      : []),
    {
      key: 'pending',
      icon: 'cloud-upload-outline',
      tone: 'warning',
      title: session.mode === 'cloud' ? 'Sent to the PC' : 'Bill photos not sent yet',
      count: session.mode === 'cloud' ? outbox.count : (pending.data?.length ?? 0),
      href: '/(tabs)/suppliers/pending-bills',
    },
  ];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const badge = unread > 99 ? '99+' : String(unread);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unread ? `Notifications, ${unread} unread` : total ? `To do, ${total} items` : 'To do, nothing waiting'}
        onPress={() => setOpen(true)}
        hitSlop={4}
        style={({ pressed }) => [styles.bell, pressed && styles.pressed]}
      >
        <Ionicons
          name="notifications-outline"
          size={24}
          color={theme.colors.text}
          accessible={false}
        />
        {unread ? (
          <View style={styles.badge}>
            <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={styles.badgeText}>{badge}</Text>
          </View>
        ) : total ? (
          <View style={styles.dot} />
        ) : null}
      </Pressable>
      <Sheet title="To do" visible={open} onClose={() => setOpen(false)}>
        <View style={styles.list}>
          {items.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${item.count}`}
              onPress={() => {
                setOpen(false);
                router.push(item.href);
              }}
              style={({ pressed }) => [styles.item, pressed && styles.pressed]}
            >
              <IconTile icon={item.icon} tone={item.count ? item.tone : 'neutral'} size={44} />
              <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={styles.itemTitle}>{item.title}</Text>
              <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={[styles.itemCount, !item.count && styles.zero]}>{item.count}</Text>
              <Ionicons
                name="chevron-forward"
                size={20}
                color={theme.colors.muted}
                accessible={false}
              />
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Recent activity"
            onPress={() => {
              setOpen(false);
              router.push('/(tabs)/home/notifications?tab=activity' as Href);
            }}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <IconTile icon="time-outline" tone="neutral" size={44} />
            <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={styles.itemTitle}>Recent activity</Text>
            <Ionicons name="chevron-forward" size={20} color={theme.colors.muted} accessible={false} />
          </Pressable>
          {!total ? <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={styles.empty}>Nothing waiting.</Text> : null}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  bell: {
    width: theme.touch,
    height: theme.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
  },
  pressed: { backgroundColor: theme.colors.neutralSoft },
  dot: {
    position: 'absolute',
    top: 11,
    right: 12,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.danger,
    borderWidth: 2,
    borderColor: theme.colors.surface,
  },
  badge: {
    position: 'absolute',
    top: 6,
    right: 4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.danger,
    borderWidth: 2,
    borderColor: theme.colors.surface,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  list: { padding: theme.spacing.sm },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    minHeight: 64,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radius.md,
  },
  itemTitle: { flex: 1, ...theme.text.bodyStrong, color: theme.colors.text },
  itemCount: { ...theme.text.titleSmall, color: theme.colors.text, fontVariant: ['tabular-nums'] },
  zero: { color: theme.colors.subtle },
  empty: {
    ...theme.text.body,
    color: theme.colors.muted,
    padding: theme.spacing.lg,
    textAlign: 'center',
  },
});
