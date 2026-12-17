import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshControl, ScrollView, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  AlertTriangle,
  Camera,
  ClipboardList,
  CloudUpload,
  CreditCard,
  Eye,
  EyeOff,
  Hourglass,
  PackageOpen,
  PackageX,
  Receipt,
  ShoppingCart,
  Tag,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react-native';
import { REPORT_CATALOG } from '@shared/report-catalog';
import { formatMoney } from '@shared/money-format';
import { requestCloudSync } from '../offline/sync-status';
import { useSession } from '../session/SessionProvider';
import { backendBaseUrl } from '../api/hc-client';
import { receiptQueue } from '../services/receipt-queue';
import { queryKeys } from '../query/keys';
import { getReceivablesSummary } from '../api/receivables-api';
import { getReport } from '../api/reports-api';
import { useLookup } from '../lookup/useLookup';
import { DASHBOARD_HIDE_KEY, hiddenDashboardValue, readDashboardPrivacy } from '../lookup/dashboard-privacy';
import { DashboardPanel } from '../lookup/DashboardPanel';
import { usePinnedReports } from '../reports/usePinnedReports';
import { useOutbox } from '../offline/useOutbox';
import { FigureUpdated } from '../offline/figure-ui';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import {
  AttentionFeed,
  BreakdownBar,
  HeroChips,
  LauncherGrid,
  MoneyHero,
  ReportStrip,
  SectionHeader,
  type Attention,
  type Launcher,
} from '../kit';
import { buildAttention, overdueShare, plural, type AttentionKey } from './home-model';
import { MyCashTile } from '../funds/MyCashScreen';
import { OwnerTile } from '../cheques/OwnerViewScreen';
import { useRepairs } from '../repairs/useRepairs';
import { jobCounts } from '../repairs/repair-model';
import { ApprovalsTile, ReturnsTile } from '../returns/ReturnParts';
import { PrintRequestsTile } from '../cards/CardParts';
import { useFeature } from '../navigation/useFeature';

const attentionIcon: Record<AttentionKey, Attention['icon']> = {
  late: AlertTriangle,
  stock: PackageX,
  bills: CloudUpload,
  waiting: Hourglass,
};
const lowStockReport = REPORT_CATALOG.find((report) => report.id === 'low-stock')!;

/**
 * Home: the cross-area front page. Money hero (customers owe), a "Needs
 * attention" feed that opens filtered lists, launchers, the dashboard
 * figures and pinned reports. Same data and permissions as before.
 */
export function HomeScreen() {
  const session = useSession(),
    router = useRouter(),
    colors = useColors();
  const { client, key } = useLookup();
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let active = true;
    void readDashboardPrivacy(SecureStore).then((value) => {
      if (active) setHidden(value);
    });
    return () => {
      active = false;
    };
  }, []);
  const toggleHidden = () =>
    setHidden((value) => {
      const next = !value;
      void SecureStore.setItemAsync(DASHBOARD_HIDE_KEY, next ? '1' : '0').catch(() => undefined);
      return next;
    });

  const cloud = session.mode === 'cloud';
  const canSell = session.can('sell'),
    canReports = session.can('reports.read');
  const outbox = useOutbox(false, cloud);
  const pinnedTiles = usePinnedReports();
  const pending = useQuery({
    queryKey: queryKeys.pendingBills({
      server: session.connection ? backendBaseUrl(session.connection) : '',
      userId: session.user?.id ?? '',
      branchId: session.branch.selected?.id ?? '',
    }),
    queryFn: () => receiptQueue().listPending(),
    enabled: !cloud,
    refetchInterval: 3000,
  });
  const receivables = useQuery({
    queryKey: key('receivables-summary'),
    queryFn: () => getReceivablesSummary(client),
    enabled: canSell,
  });
  const lowStock = useQuery({
    queryKey: key('report', { id: 'low-stock', period: 'thisMonth', home: true }),
    queryFn: async () => {
      const report = await getReport(client, lowStockReport, { period: 'thisMonth' });
      return { ...(report.summary ?? {}), cloudMissing: Boolean(report.cloudMissing) };
    },
    enabled: canReports,
    // The full report runs on the PC: reuse it for a few minutes; pull-to-refresh forces it.
    staleTime: 5 * 60_000,
  });

  const refresh = () => {
    if (cloud) {
      void requestCloudSync();
      return;
    }
    setRefreshRevision((value) => value + 1);
    void pending.refetch();
    if (canSell) void receivables.refetch();
    if (canReports) void lowStock.refetch();
  };

  const money = (value: string) => (hidden ? hiddenDashboardValue : formatMoney(value));
  const summary = receivables.data;
  const attention = buildAttention({
    hidden,
    receivables: canSell ? receivables : undefined,
    lowStock: canReports ? lowStock : undefined,
    unsentBills: !cloud && session.can('supplierBills.capture') ? (pending.data?.length ?? 0) : 0,
    waiting: cloud ? outbox.count : 0,
    failed: cloud ? (outbox.data ?? []).filter((row) => row.local_status === 'refused' || row.local_status === 'failed').length : 0,
    cloud,
  }).map<Attention>((item) => ({
    ...item,
    icon: attentionIcon[item.key],
    onPress: () => router.push(item.href as never),
    onRetry: item.key === 'late' ? () => void receivables.refetch() : item.key === 'stock' ? () => void lowStock.refetch() : undefined,
  }));

  const repairs = useRepairs();
  const readyRepairs = repairs.data ? jobCounts(repairs.data).ready : 0;
  const available = useFeature();
  // Only what works now, in this mode and role (owner rule: never a launcher to "unavailable").
  const launchers: Launcher[] = [
    ...(session.can('orders.create')
      ? [{ key: 'order', label: 'New order', icon: ShoppingCart, onPress: () => router.push('/(tabs)/sell/new-order') }]
      : []),
    ...(available('customerPayment') && session.can('payments.create')
      ? [{ key: 'payment', label: 'Payment', icon: Wallet, onPress: () => router.push('/(tabs)/sell/payment') }]
      : []),
    { key: 'orders', label: 'Orders', icon: Receipt, onPress: () => router.push('/(tabs)/sell/orders') },
    // Repairs sit with the other everyday features (they work on cloud-paired phones).
    ...(available('repairs')
      ? [
          { key: 'repairs', label: 'Repairs', icon: Wrench, badge: readyRepairs || undefined, onPress: () => router.push('/(tabs)/home/repairs') },
          { key: 'repair-new', label: 'New repair', icon: Wrench, onPress: () => router.push('/(tabs)/home/repair-new') },
        ]
      : []),
    // The money customers owe (the same screen the "Customers owe" card opens). Warranty stays inside Repairs.
    ...(canSell ? [{ key: 'receivables', label: 'Receivables', icon: Users, onPress: () => router.push('/(tabs)/sell/receivables') }] : []),
    { key: 'price', label: 'Price check', icon: Tag, onPress: () => router.push('/(tabs)/stock/price-check') },
    // Counting corrects stock totals (admin-only on the PC); employees get receiving. Both need the shop Wi-Fi.
    ...(available('count') ? [{ key: 'count', label: 'Count', icon: ClipboardList, onPress: () => router.push('/(tabs)/stock/count') }] : []),
    ...(session.user?.role !== 'ADMIN' && available('receive')
      ? [{ key: 'receive', label: 'Receive', icon: PackageOpen, onPress: () => router.push('/(tabs)/stock/receive') }]
      : []),
    ...(session.can('supplierPayments.write')
      ? [{ key: 'pay-supplier', label: 'Pay supplier', icon: CreditCard, onPress: () => router.push('/(tabs)/suppliers/payment') }]
      : []),
    ...(session.can('supplierBills.capture')
      ? [{ key: 'bill', label: 'Bill photo', icon: Camera, onPress: () => router.push('/(tabs)/suppliers/bill') }]
      : []),
  ];

  const quickActions = (
    <View className="gap-2.5">
      <SectionHeader title="Quick actions" />
      <LauncherGrid items={launchers} />
    </View>
  );
  const numbers = <DashboardPanel refreshRevision={refreshRevision} hidden={hidden} />;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-5 px-4 pb-28 pt-4"
      refreshControl={<RefreshControl refreshing={pending.isRefetching || receivables.isRefetching} tintColor={colors.primary} onRefresh={refresh} />}
    >
      {canSell ? (
        <View className="gap-1.5">
          <MoneyHero
            testID="home-hero"
            label="Customers owe"
            value={summary ? money(summary.totalOutstanding) : undefined}
            error={receivables.isError ? (cloud ? 'Not synced yet' : 'Not loaded') : undefined}
            onPress={() => router.push('/(tabs)/sell/receivables')}
            trailing={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={hidden ? 'Show amounts' : 'Hide amounts'}
                onPress={toggleHidden}
                hitSlop={6}
                className="-my-1 h-10 w-10 items-center justify-center rounded-full bg-muted active:opacity-70"
              >
                {hidden ? <EyeOff size={18} color={colors.foreground} /> : <Eye size={18} color={colors.foreground} />}
              </Pressable>
            }
          >
            {summary ? (
              <>
                <BreakdownBar
                  hidden={hidden}
                  parts={[
                    { key: 'overdue', label: 'Overdue', value: overdueShare(summary.totalOutstanding, summary.totalOverdue), tone: 'danger', display: formatMoney(summary.totalOverdue) },
                    { key: 'current', label: 'Not yet due', value: 1 - overdueShare(summary.totalOutstanding, summary.totalOverdue), tone: 'brand' },
                  ]}
                />
                <HeroChips
                  chips={[
                    ...(summary.customersOverdue ? [{ label: `${summary.customersOverdue} late`, tone: 'danger' as const }] : []),
                    ...(summary.atRiskCount ? [{ label: `${summary.atRiskCount} at risk`, tone: 'warning' as const }] : []),
                    { label: plural(summary.customersWithBalance, 'customer') },
                  ]}
                />
              </>
            ) : null}
          </MoneyHero>
          <FigureUpdated at={summary?.snapshotUpdatedAt} />
        </View>
      ) : null}

      {/* Quick actions sit right under the money hero, for everyone. */}
      {quickActions}

      {cloud ? <MyCashTile hidden={hidden} hide={hiddenDashboardValue} /> : null}
      {cloud ? <OwnerTile /> : null}
      {cloud ? <ReturnsTile /> : null}
      {cloud ? <ApprovalsTile /> : null}
      {cloud ? <PrintRequestsTile /> : null}

      <View className="gap-2.5">
        <SectionHeader title="Needs attention" />
        <AttentionFeed items={attention} />
      </View>

      {numbers}

      {canReports ? (
        <View className="gap-2.5">
          <SectionHeader title="Reports" action={{ label: 'All', onPress: () => router.push('/(tabs)/more/reports') }} />
          <ReportStrip items={pinnedTiles} />
        </View>
      ) : null}
    </ScrollView>
  );
}
