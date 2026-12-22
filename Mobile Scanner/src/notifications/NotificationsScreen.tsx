import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import {
  ArrowDownLeft, ArrowUpRight, Bell, CheckCheck, CircleAlert, CircleCheck, Printer, Receipt, Undo2, UserPlus, Wallet, Wrench,
  type LucideIcon,
  PackageX,
} from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { Segmented } from '../ui/Segmented';
import { Pressable } from '../ui/Pressable';
import { EntityRow, RowGroup, StatusChips } from '../kit';
import {
  ACTIVITY_FILTERS, activityTone, notificationTone, phoneHref, timeAgo,
  type ActivityFilter, type ActivityRow, type BellNotification,
} from './bell-model';
import { useBell, useBellActions } from './useBell';

type Tab = 'notifications' | 'activity';
const TABS: { value: Tab; label: string }[] = [
  { value: 'notifications', label: 'Notifications' },
  { value: 'activity', label: 'Recent activity' },
];

const money = (amount: string | null, currency: string | null) =>
  amount ? formatMoney(amount, currency === 'LBP' ? 'LBP' : 'USD') : undefined;

const KIND_ICON: Record<string, LucideIcon> = {
  ACTION_APPLIED: CircleCheck, ACTION_REFUSED: CircleAlert, ACTION_FAILED: CircleAlert,
  RETURN_APPROVED: Undo2, RETURN_REJECTED: Undo2,
  TRANSFER_RECEIVED: ArrowDownLeft, TRANSFER_CANCELLED: ArrowUpRight,
  PAYMENT_RECORDED: Wallet,
  HANDOVER_WAITING: Wallet, HANDOVER_CONFIRMED: Wallet, HANDOVER_REJECTED: Wallet,
  PRINT_DONE: Printer, PRINT_DISMISSED: Printer,
  STOCK_MISSING_REPORTED: PackageX, STOCK_EXCEPTION_UPDATED: PackageX,
  REPAIR_CREATED: Wrench, CUSTOMER_CREATED: UserPlus,
};
const ACTIVITY_ICON: Record<string, LucideIcon> = {
  service: Wrench, customer_payment: ArrowDownLeft, customer_debt: Receipt, supplier_payment: ArrowUpRight, supplier_debt: Receipt,
};

/** The bell: what is addressed to me, and what the shop did lately. */
export function NotificationsScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'activity' ? 'activity' : 'notifications');
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const colors = useColors();
  const { notifications, activity, cloud } = useBell(filter, tab === 'activity');
  const { markRead, markAllRead } = useBellActions();
  const router = useRouter();
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unread ?? 0;

  const open = (href: string | null) => {
    if (href) router.push(href as Href);
  };
  const openNotification = (item: BellNotification) => {
    if (!item.readAt) markRead.mutate(item.id);
    open(phoneHref(item.route, item.kind, item.entityType, item.entityId));
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Notifications' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={
          <RefreshControl
            refreshing={false}
            tintColor={colors.primary}
            onRefresh={() => {
              if (cloud) void refreshFromUser();
              void notifications.refetch();
              if (tab === 'activity') void activity.refetch();
            }}
          />
        }
      >
        <Segmented label="Bell" options={TABS.map((t) => ({ ...t, label: t.value === 'notifications' && unread ? `${t.label} · ${unread}` : t.label }))} value={tab} onChange={setTab} />
        {tab === 'notifications' ? (
          <>
            {unread ? (
              <View className="flex-row justify-end">
                <Pressable
                  testID="bell-read-all"
                  accessibilityRole="button"
                  onPress={() => markAllRead.mutate(items)}
                  disabled={markAllRead.isPending}
                  className="h-10 flex-row items-center gap-1.5 rounded-full px-3 active:bg-muted"
                >
                  <CheckCheck size={16} color={colors.primary} />
                  <Text className="font-sans-semibold text-sm text-primary">Mark all read</Text>
                </Pressable>
              </View>
            ) : null}
            {items.length ? (
              <RowGroup>
                {items.map((item) => (
                  <EntityRow
                    key={item.id}
                    testID={`bell-${item.id}`}
                    icon={KIND_ICON[item.kind] ?? Bell}
                    ring={item.readAt ? undefined : 'brand'}
                    name={item.title}
                    meta={[item.body, timeAgo(item.createdAt)].filter(Boolean).join(' · ')}
                    amount={money(item.amount, item.currency)}
                    amountTone={notificationTone(item.kind)}
                    pill={item.readAt ? undefined : { label: 'New', tone: 'brand' }}
                    onPress={() => openNotification(item)}
                  />
                ))}
              </RowGroup>
            ) : (
              <Empty text={notifications.isLoading ? 'Loading…' : 'Nothing new. What the shop PC does with your work shows here.'} />
            )}
          </>
        ) : (
          <>
            <StatusChips chips={ACTIVITY_FILTERS} value={filter} onChange={setFilter} />
            {activity.data?.items.length ? (
              <RowGroup>
                {activity.data.items.map((row: ActivityRow) => (
                  <EntityRow
                    key={row.id}
                    icon={ACTIVITY_ICON[row.kind] ?? Receipt}
                    name={row.title}
                    meta={[row.actor, timeAgo(row.occurredAt)].filter(Boolean).join(' · ')}
                    amount={money(row.amount, row.currency)}
                    amountTone={activityTone(row.kind)}
                    onPress={row.route ? () => open(phoneHref(row.route)) : undefined}
                  />
                ))}
              </RowGroup>
            ) : (
              <Empty text={activity.isLoading ? 'Loading…' : 'No recent activity here yet.'} />
            )}
          </>
        )}
      </ScrollView>
    </>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View className="py-6">
      <Text className="text-center text-sm text-muted-foreground">{text}</Text>
    </View>
  );
}
