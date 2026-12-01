import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import {
  AlertTriangle,
  BarChart3,
  Banknote,
  Camera,
  CloudUpload,
  FileText,
  MessageCircle,
  PackageX,
  Phone,
  Receipt,
  ShoppingCart,
  Wallet,
} from 'lucide-react-native';
import { Text } from '../components/ui/text';
import {
  ActionRow,
  AttentionFeed,
  BreakdownBar,
  EntityRow,
  EntityRowSkeleton,
  FilterSheet,
  HeroChips,
  InlineError,
  KpiStrip,
  LauncherGrid,
  MoneyHero,
  ProfileHeader,
  ProgressRow,
  ReportStrip,
  RowGroup,
  Specimen,
  StatusChips,
  Tabs,
  Timeline,
  activeFilterCount,
  progressOf,
  type TimelineEntry,
} from '../kit';

type Mode = 'normal' | 'loading' | 'empty' | 'error';
const ARABIC = 'محمد عبد الرحمن الحسيني للأجهزة المنزلية والكهربائية';
const HUGE = '$12,345,678.90';
const noop = () => undefined;
const filterDefaults = { branch: 'all', tier: 'all', sort: 'balance' };

const timeline: TimelineEntry[] = [
  { id: '1', date: '2026-11-26', title: 'Payment', meta: 'Cash', amount: '$150.00', direction: 'in', balance: '$1,250.00' },
  { id: '2', date: '2026-11-12', title: 'Fridge LG 420L', meta: 'Invoice 1042', amount: '$1,400.00', direction: 'out', balance: '$1,400.00' },
  { id: '3', date: '2026-10-30', title: 'Payment', amount: '$0.00', direction: 'in', balance: '$0.00' },
  { id: '4', date: '2026-10-02', title: ARABIC, amount: HUGE, direction: 'out', balance: HUGE },
];

/**
 * Admin-only gallery of the pattern kit with sample data, including the edge
 * cases every screen must survive: long Arabic names, $0, huge amounts,
 * empty, loading and error. Every figure here is sample data.
 */
export function DesignPreview() {
  const [mode, setMode] = useState<Mode>('normal');
  const [chip, setChip] = useState('late');
  const [tab, setTab] = useState<'activity' | 'plans' | 'info'>('activity');
  const [sheet, setSheet] = useState(false);
  const [filters, setFilters] = useState(filterDefaults);
  const loading = mode === 'loading',
    empty = mode === 'empty',
    error = mode === 'error';
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-6 p-4 pb-28">
      <View className="gap-2">
        <Text accessibilityRole="header" className="font-sans-bold text-2xl">
          Pattern kit
        </Text>
        <StatusChips<Mode>
          value={mode}
          onChange={setMode}
          chips={[
            { value: 'normal', label: 'Normal' },
            { value: 'loading', label: 'Loading' },
            { value: 'empty', label: 'Empty' },
            { value: 'error', label: 'Error' },
          ]}
        />
      </View>

      <Specimen title="Money hero · breakdown · chips">
        <MoneyHero label="Customers owe" value={loading ? undefined : empty ? '$0.00' : HUGE} error={error ? 'Not loaded' : undefined}>
          {!loading && !error ? (
            <>
              <BreakdownBar
                parts={
                  empty
                    ? [
                        { key: 'a', label: 'On time', value: 0, tone: 'brand', display: '$0.00' },
                        { key: 'b', label: 'Overdue', value: 0, tone: 'danger', display: '$0.00' },
                      ]
                    : [
                        { key: 'a', label: 'Debts', value: '8,100,000', tone: 'brand', display: '$8.1M' },
                        { key: 'b', label: 'Plans', value: '3,000,000', tone: 'success', display: '$3.0M' },
                        { key: 'c', label: 'Overdue', value: '1,245,678.90', tone: 'danger', display: '$1.2M' },
                        { key: 'd', label: 'Deposits', value: '0', tone: 'warning', display: '$0.00' },
                      ]
                }
              />
              <HeroChips chips={empty ? [] : [{ label: 'Late $400', tone: 'danger' }, { label: 'Next 30 Nov $150', tone: 'brand' }, { label: 'Paid 12 Nov' }]} />
            </>
          ) : null}
        </MoneyHero>
      </Specimen>

      <Specimen title="KPI strip">
        <KpiStrip
          items={[
            { key: 'owed', label: 'Owed', value: loading ? undefined : empty ? '$0.00' : HUGE, active: chip === 'all', onPress: () => setChip('all') },
            { key: 'overdue', label: 'Overdue', value: loading ? undefined : empty ? '$0.00' : '$9,340.00', tone: 'danger', active: chip === 'late', onPress: () => setChip('late') },
            { key: 'week', label: 'Due this week', value: loading ? undefined : empty ? '$0.00' : '$2,100.00', tone: 'warning', active: chip === 'soon', onPress: () => setChip('soon') },
          ]}
        />
      </Specimen>

      <Specimen title="Status chips · filter sheet">
        <StatusChips
          value={chip}
          onChange={setChip}
          onFilter={() => setSheet(true)}
          activeFilters={activeFilterCount(filters, filterDefaults)}
          chips={[
            { value: 'all', label: 'All', count: empty ? 0 : 1284 },
            { value: 'late', label: 'Late', count: empty ? 0 : 52 },
            { value: 'soon', label: 'Due soon', count: empty ? 0 : 17 },
            { value: 'prepaid', label: 'Prepaid', count: 3 },
            { value: 'paid', label: 'Paid up' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        <FilterSheet
          visible={sheet}
          onClose={() => setSheet(false)}
          values={filters}
          defaults={filterDefaults}
          onApply={(values) => setFilters(values as typeof filterDefaults)}
          sections={[
            { key: 'branch', title: 'Branch', options: [{ value: 'all', label: 'All' }, { value: 'barja', label: 'Barja' }, { value: 'jadra', label: 'Jadra' }] },
            { key: 'tier', title: 'Standing', options: [{ value: 'all', label: 'All' }, { value: 'late', label: 'Late' }, { value: 'critical', label: 'Critical' }] },
            { key: 'sort', title: 'Sort', options: [{ value: 'balance', label: 'Balance' }, { value: 'name', label: 'Name' }, { value: 'paid', label: 'Last payment' }, { value: 'late', label: 'Oldest late' }] },
          ]}
        />
      </Specimen>

      <Specimen title="Customer rows · long-press">
        {loading ? (
          <RowGroup>
            <EntityRowSkeleton count={3} />
          </RowGroup>
        ) : error ? (
          <InlineError message="Customers not loaded" onRetry={noop} />
        ) : empty ? (
          <AttentionFeed items={[]} allClear="No customers match" />
        ) : (
          <RowGroup>
            <EntityRow
              name="Rami Haddad"
              meta="3 late · since 2 Oct"
              amount="$1,250.00"
              amountTone="danger"
              ring="danger"
              pill={{ label: 'Late', tone: 'danger' }}
              onPress={noop}
              actions={[
                { label: 'Take payment', icon: Wallet, onPress: noop, tone: 'success' },
                { label: 'Call', icon: Phone, onPress: noop },
                { label: 'WhatsApp', icon: MessageCircle, onPress: noop },
                { label: 'Statement', icon: FileText, onPress: noop, tone: 'neutral' },
              ]}
            />
            <EntityRow name={ARABIC} meta="Due 30 Nov" amount={HUGE} ring="warning" pill={{ label: 'Due soon', tone: 'warning' }} onPress={noop} />
            <EntityRow name="Lina K." meta="Last paid 12 Nov" amount="$0.00" amountTone="success" pill={{ label: 'Paid up', tone: 'success' }} onPress={noop} />
          </RowGroup>
        )}
      </Specimen>

      <Specimen title="Profile header · action row · tabs">
        <ProfileHeader
          name={ARABIC}
          meta="Barja · since 2021"
          ring="danger"
          chips={[{ label: 'Critical', tone: 'danger' }, { label: 'Prepaid', tone: 'brand' }]}
          contacts={[
            { label: 'Call', icon: Phone, onPress: noop },
            { label: 'WhatsApp', icon: MessageCircle, onPress: noop },
          ]}
        />
        <ActionRow
          actions={[
            { label: 'Pay', icon: Wallet, onPress: noop },
            { label: 'Order', icon: ShoppingCart, onPress: noop },
            { label: 'Statement', icon: FileText, onPress: noop },
            { label: 'Prepaid', icon: Banknote, onPress: noop, disabled: true },
          ]}
        />
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'activity', label: 'Activity' },
            { value: 'plans', label: 'Plans', count: empty ? 0 : 3 },
            { value: 'info', label: 'Info' },
          ]}
        />
      </Specimen>

      <Specimen title="Timeline · running balance">
        {loading ? (
          <RowGroup>
            <EntityRowSkeleton count={2} />
          </RowGroup>
        ) : error ? (
          <InlineError message="Statement not loaded" onRetry={noop} />
        ) : (
          <Timeline
            entries={empty ? [] : timeline}
            opening={empty ? undefined : { label: 'Opening', value: '$0.00' }}
            closing={empty ? undefined : { label: 'Closing', value: '$1,250.00' }}
          />
        )}
      </Specimen>

      <Specimen title="Progress rows">
        {loading ? (
          <RowGroup>
            <EntityRowSkeleton count={2} />
          </RowGroup>
        ) : empty ? (
          <AttentionFeed items={[]} allClear="No plans" />
        ) : (
          <RowGroup>
            <ProgressRow title="Fridge LG 420L" meta="4 of 12 paid · next 30 Nov" amount="$150.00" progress={progressOf(4, 12)} pill={{ label: 'On time', tone: 'success' }} onPress={noop} />
            <ProgressRow title={ARABIC} meta="0 of 24 paid" amount={HUGE} progress={progressOf(0, 24)} tone="danger" pill={{ label: 'Late', tone: 'danger' }} onPress={noop} />
            <ProgressRow title="Deposit · TV 65in" meta="$300 of $900" progress={progressOf('300', '900')} tone="warning" pill={{ label: 'Waiting', tone: 'warning' }} />
          </RowGroup>
        )}
      </Specimen>

      <Specimen title="Needs attention">
        <AttentionFeed
          items={
            empty
              ? []
              : [
                  { key: 'late', icon: AlertTriangle, tone: 'danger', title: 'Late customers', meta: '52 customers', value: HUGE, onPress: noop, state: loading ? 'loading' : error ? 'error' : undefined, onRetry: noop },
                  { key: 'stock', icon: PackageX, tone: 'warning', title: 'Low stock', meta: '4 out of stock', value: '18', onPress: noop },
                  { key: 'bills', icon: CloudUpload, tone: 'warning', title: 'Unsent bills', value: '3', onPress: noop },
                ]
          }
        />
      </Specimen>

      <Specimen title="Launcher grid">
        <LauncherGrid
          items={[
            { key: 'order', label: 'New order', icon: ShoppingCart, onPress: noop },
            { key: 'pay', label: 'Payment', icon: Wallet, onPress: noop },
            { key: 'orders', label: 'Orders', icon: Receipt, onPress: noop },
            { key: 'bill', label: 'Bill photo', icon: Camera, onPress: noop, badge: 3 },
          ]}
        />
      </Specimen>

      <Specimen title="Pinned reports">
        <ReportStrip
          items={[
            { key: 'sales', title: 'Sales summary', icon: BarChart3, onPress: noop },
            { key: 'aging', title: 'Receivables aging', icon: BarChart3, figure: HUGE, onPress: noop },
            { key: 'cash', title: 'Cash flow', icon: BarChart3, onPress: noop },
          ]}
        />
      </Specimen>
    </ScrollView>
  );
}
