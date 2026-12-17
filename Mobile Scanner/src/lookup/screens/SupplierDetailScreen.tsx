import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Camera, FileDown, Phone, Share2, Wallet } from 'lucide-react-native';
import { getSupplier, getSupplierStatement } from '../../api/supplier-lookup-api';
import { useLookup } from '../useLookup';
import { contactPhone, localDate } from '../filters';
import { Skeleton } from '../../components/ui/misc';
import { Text } from '../../components/ui/text';
import {
  ActionRow,
  HeroChips,
  HeaderIcon,
  InfoRows,
  InlineError,
  MoneyHero,
  ProfileHeader,
  Tabs,
  displayRange,
  type RowAction,
} from '../../kit';
import { monthsBack } from '../../customers/customer-model';
import { balanceView, paidProgress, tabFromParam, type SupplierTab } from '../../suppliers/supplier-model';
import { SupplierBills, SupplierPurchases, SupplierStatementTab } from '../../suppliers/SupplierTabs';
import { openContact } from './CustomersScreen';
import { SentRows } from '../../offline/SentRows';
import { useStatementExport } from './StatementScreen';
import { useFeature } from '../../navigation/useFeature';

/**
 * Supplier profile: identity with a call icon, the We owe / Credit hero with
 * a paid-of-billed bar, round actions (Statement PDF exports directly), then Purchases / Bills / Statement /
 * Info tabs in place. Every amount is the PC's own figure.
 */
export function SupplierDetailScreen() {
  const { id = '', tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>(),
    { client, key, session } = useLookup(),
    router = useRouter();
  const available = useFeature();
  // Purchases and the statement are read on the PC: on a cloud phone those tabs are not offered.
  const [wantedTab, setTab] = useState<SupplierTab>(() => tabFromParam(tabParam));
  const tab: SupplierTab = (wantedTab === 'purchases' && !available('supplierPurchases')) || (wantedTab === 'statement' && !available('statement')) ? 'bills' : wantedTab;
  const cloud = session.mode === 'cloud';
  const supplier = useQuery({
    queryKey: key('supplier', { id }),
    queryFn: () => getSupplier(client, id),
    enabled: session.can('suppliers.read'),
  });
  // Statement tab: the last 6 months of the PC's statement.
  const today = localDate();
  const range = { from: monthsBack(today, 5), to: today };
  const statementKey = key('supplier-statement', { id, ...range });
  const loadStatement = () => getSupplierStatement(client, id, range);
  const queryClient = useQueryClient();
  const statement = useQuery({
    queryKey: statementKey,
    queryFn: loadStatement,
    // Like the purchases and statement routes, these need the shop PC.
    enabled: tab === 'statement' && !cloud,
  });
  const data = supplier.data;
  const exporter = useStatementExport(statement.data, data?.name, displayRange(range.from, range.to), 'supplier');
  const progress = data?.summary ? paidProgress(data.summary) : undefined;
  const branchName =
    session.branch.branches.find((branch) => branch.id === data?.branchId)?.name ?? session.branch.selected?.name;
  const view = data ? balanceView(data.balance) : undefined;

  const openStatement = () => router.push({ pathname: '/(tabs)/suppliers/detail/[id]/statement', params: { id } });
  const actions: RowAction[] = [
    ...(session.can('supplierPayments.write')
      ? [{ label: 'Pay', icon: Wallet, onPress: () => router.push({ pathname: '/(tabs)/suppliers/payment', params: { supplierId: id } }) }]
      : []),
    ...(session.can('supplierBills.capture')
      ? [{ label: 'Bill photo', icon: Camera, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/suppliers/bill', params: { supplierId: id } }) }]
      : []),
    {
      label: exporter.exporting ? 'Exporting…' : 'Statement PDF',
      icon: FileDown,
      tone: 'neutral' as const,
      // The last 6 months, the same as the Statement tab; the PC's statement is shop Wi-Fi only.
      disabled: cloud || exporter.exporting,
      onPress: () => void exporter.exportPdf(() => queryClient.fetchQuery({ queryKey: statementKey, queryFn: loadStatement })),
    },
  ];

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Supplier',
          headerRight:
            tab === 'statement' && !cloud
              ? () => (
                  <>
                    <HeaderIcon label="Export PDF" icon={FileDown} onPress={() => void exporter.exportPdf()} busy={exporter.exporting} disabled={!statement.data} />
                    <HeaderIcon label="Share" icon={Share2} onPress={exporter.shareText} disabled={!statement.data} />
                  </>
                )
              : undefined,
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-28 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={
          <RefreshControl
            refreshing={supplier.isRefetching}
            onRefresh={() => {
              void supplier.refetch();
              if (tab === 'statement') void statement.refetch();
            }}
          />
        }
      >
        {supplier.isError ? (
          <InlineError message={supplier.error?.message ?? 'Supplier not loaded'} onRetry={() => void supplier.refetch()} />
        ) : !data ? (
          <View className="flex-row items-center gap-3">
            <Skeleton className="h-14 w-14 rounded-full bg-slate-200" />
            <Skeleton className="h-6 w-48 rounded-md bg-slate-200" />
          </View>
        ) : (
          <ProfileHeader
            name={data.name}
            meta={[data.companyName, branchName].filter(Boolean).join(' · ')}
            chips={data.isActive ? [] : [{ label: 'Archived', tone: 'neutral' }]}
            contacts={data.phone ? [{ label: 'Call', icon: Phone, onPress: () => openContact(`tel:+${contactPhone(data.phone)}`) }] : []}
          />
        )}

        <MoneyHero
          testID="supplier-hero"
          label={view?.label ?? 'We owe'}
          value={view?.amount}
          tone={view?.tone}
          error={supplier.isError ? 'Not loaded' : undefined}
        >
          {progress ? (
            <View className="gap-2">
              {/* Display only: the paid share of billed sets the bar; the text is the PC's totals. */}
              <View accessible={false} className="h-2.5 overflow-hidden rounded-full bg-muted">
                <View className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
              </View>
              <Text className="text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                {progress.legend}
              </Text>
              {progress.credits ? <HeroChips chips={[{ label: progress.credits, tone: 'brand' }]} /> : null}
            </View>
          ) : null}
        </MoneyHero>

        <ActionRow actions={actions} />

        <SentRows type="supplier_payment.create" match={(payload) => payload.supplierId === id} />
        {exporter.exportError ? <InlineError message={exporter.exportError} /> : null}

        <Tabs<SupplierTab>
          value={tab}
          onChange={setTab}
          tabs={[
            ...(available('supplierPurchases') ? [{ value: 'purchases' as const, label: 'Purchases' }] : []),
            { value: 'bills' as const, label: 'Bills' },
            ...(available('statement') ? [{ value: 'statement' as const, label: 'Statement' }] : []),
            { value: 'info' as const, label: 'Info' },
          ]}
        />

        {tab === 'purchases' && !cloud ? <SupplierPurchases supplierId={id} /> : null}
        {tab === 'bills' ? <SupplierBills supplierId={id} /> : null}
        {tab === 'statement' && !cloud ? (
          <View className="gap-3">
            <SupplierStatementTab statement={statement} range={range} onRetry={() => void statement.refetch()} onFull={openStatement} />
          </View>
        ) : null}
        {tab === 'info' && data ? (
          <InfoRows
            rows={[
              ['Company', data.companyName],
              ['Phone', data.phone],
              ['Email', data.email],
              ['Branch', branchName],
              ['Notes', data.notes],
            ]}
          />
        ) : null}
      </ScrollView>
    </>
  );
}
