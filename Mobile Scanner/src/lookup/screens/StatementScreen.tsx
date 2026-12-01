import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, SectionList, Share, View } from 'react-native';
import { FileDown, Share2 } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import type { ReportColumnSpec } from '@shared/report-columns';
import type { StatementRead } from '@shared/lookup-contracts';
import { getCustomer, getCustomerStatement } from '../../api/customers-api';
import { getSupplierStatement } from '../../api/supplier-lookup-api';
import { useLookup } from '../useLookup';
import { RangeFilter } from '../FilterControls';
import { localDate, monthRange } from '../filters';
import { Text } from '../../components/ui/text';
import { exportReportPdf } from '../../reports/report-pdf';
import {
  ChoiceChip,
  DockedBar,
  EntityRowSkeleton,
  HeaderIcon,
  InfoRows,
  InlineError,
  MoneyHero,
  MonthHeader,
  PinnedBalance,
  TimelineRow,
  displayDate,
  displayRange,
} from '../../kit';
import { monthsBack, statementPdfRows, statementSections } from '../../customers/customer-model';

type Period = 'month' | 'quarter' | 'half' | 'custom';
const periods: { value: Period; label: string }[] = [
  { value: 'month', label: 'This month' },
  { value: 'quarter', label: '3 months' },
  { value: 'half', label: '6 months' },
  { value: 'custom', label: 'Custom' },
];
const pdfColumns: ReportColumnSpec[] = [
  { label: 'Date', kind: 'text', key: 'date' },
  { label: 'Description', kind: 'text', key: 'description' },
  { label: 'Amount', kind: 'money', key: 'amount', currencyKey: 'currency', numeric: true },
  { label: 'Effect', kind: 'signedMoney', key: 'effect', numeric: true },
  { label: 'Balance', kind: 'money', key: 'balance', numeric: true },
] as ReportColumnSpec[];

/**
 * Statement of account: the PC's document as a month-grouped ledger with
 * sticky month headers and its running balance; opening on top, closing
 * docked at the bottom. PDF and Share sit in the header.
 */
export function StatementScreen({ party }: { party: 'customer' | 'supplier' }) {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    { client, key } = useLookup();
  const [period, setPeriod] = useState<Period>('month'),
    [custom, setCustom] = useState(monthRange);
  const today = localDate();
  const range =
    period === 'custom'
      ? custom
      : { from: period === 'month' ? monthRange().from : monthsBack(today, period === 'quarter' ? 2 : 5), to: today };
  const statement = useQuery({
    queryKey: key(`${party}-statement`, { id, ...range }),
    queryFn: () => (party === 'customer' ? getCustomerStatement(client, id, range) : getSupplierStatement(client, id, range)),
  });
  const customer = useQuery({
    queryKey: key('customer', { id }),
    queryFn: () => getCustomer(client, id),
    enabled: party === 'customer',
  });
  const data = statement.data;
  const name = party === 'customer' ? customer.data?.name : undefined;
  const rangeLabel = displayRange(range.from, range.to);

  const { exportPdf, shareText, exporting, exportError } = useStatementExport(data, name, rangeLabel, party);

  const sections = data ? statementSections(data, party) : [];
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Statement',
          headerRight: () => (
            <>
              <HeaderIcon label="Export PDF" icon={FileDown} onPress={() => void exportPdf()} busy={exporting} disabled={!data} />
              <HeaderIcon label="Share" icon={Share2} onPress={shareText} disabled={!data} />
            </>
          ),
        }}
      />
      <View className="flex-1 bg-background">
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled
          contentContainerClassName="pb-6"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={statement.isRefetching} onRefresh={() => void statement.refetch()} />}
          ListHeaderComponent={
            <View className="gap-3 px-4 pb-3 pt-4">
              <MoneyHero
                label="Closing balance"
                value={data ? formatMoney(data.closingBalance) : undefined}
                error={statement.isError ? 'Not loaded' : undefined}
              >
                {data ? (
                  <Text numberOfLines={1} className="text-[13px] text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {name ? `${rangeLabel} · ${name.trim()}` : rangeLabel}
                  </Text>
                ) : null}
              </MoneyHero>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                {periods.map((item) => (
                  <ChoiceChip key={item.value} label={item.label} selected={period === item.value} onPress={() => setPeriod(item.value)} />
                ))}
              </ScrollView>
              {period === 'custom' ? <RangeFilter value={custom} onChange={setCustom} /> : null}
              {exportError ? <InlineError message={exportError} /> : null}
              {statement.isError ? (
                <InlineError message={statement.error?.message ?? 'Statement not loaded'} onRetry={() => void statement.refetch()} />
              ) : null}
              {data ? (
                <View className="-mb-3 overflow-hidden rounded-t-2xl border-x border-t border-border">
                  <PinnedBalance label={`Opening ${displayDate(range.from)}`} value={formatMoney(data.openingBalance)} />
                </View>
              ) : null}
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View className="mx-4 border-x border-border">
              <MonthHeader month={section.month} balance />
            </View>
          )}
          renderItem={({ item, index }) => (
            <View className="mx-4 border-x border-border">
              <TimelineRow entry={item} first={index === 0} />
            </View>
          )}
          ListEmptyComponent={
            statement.isPending ? (
              <View className="mx-4 overflow-hidden rounded-2xl border border-border">
                <EntityRowSkeleton count={4} />
              </View>
            ) : data ? (
              <View className="mx-4 border-x border-border bg-card py-8">
                <Text className="text-center text-sm text-muted-foreground">No movements in this period</Text>
              </View>
            ) : null
          }
          ListFooterComponent={
            <View className="gap-4">
              {data ? <View className="mx-4 h-3 rounded-b-2xl border-x border-b border-border bg-card" /> : null}
              {data?.aging ? (
                <View className="gap-2 px-4">
                  <Text className="font-sans-bold text-base">{`Aging · ${displayDate(data.aging.asOf)}`}</Text>
                  <InfoRows rows={[...data.aging.buckets.map((bucket): [string, string] => [bucket.label.split(' / ')[0]!, formatMoney(bucket.amount)]), ['Total', formatMoney(data.aging.total)]]} />
                </View>
              ) : null}
            </View>
          }
        />
        {data ? (
          <DockedBar>
            <View className="flex-1">
              <PinnedBalance label="Closing balance" value={formatMoney(data.closingBalance)} strong />
            </View>
          </DockedBar>
        ) : null}
      </View>
    </>
  );
}

/** PDF export and plain-text share of a statement, for the header icons. */
export function useStatementExport(
  data: StatementRead | undefined,
  name: string | undefined,
  rangeLabel: string,
  party: 'customer' | 'supplier' = 'customer'
) {
  const { session } = useLookup();
  const [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState('');
  /** Exports the loaded statement, or loads it first with `load` (profile "Statement PDF"). */
  const exportPdf = async (load?: () => Promise<StatementRead>) => {
    if (!data && !load) return;
    setExporting(true);
    setExportError('');
    try {
      const doc = data ?? (await load!());
      await exportReportPdf({
        title: name ? `Statement · ${name}` : 'Statement of account',
        period: rangeLabel,
        branch: session.branch.selected?.name ?? '',
        summary: [
          { label: 'Opening', text: formatMoney(doc.openingBalance), money: true },
          { label: 'Closing', text: formatMoney(doc.closingBalance), money: true },
        ],
        columns: pdfColumns,
        rows: statementPdfRows(doc, party),
        generatedAt: new Date(),
      });
    } catch (failure) {
      setExportError((failure as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const shareText = () => {
    if (!data) return;
    void Share.share({
      message: [
        name ? `Statement · ${name}` : 'Statement of account',
        rangeLabel,
        `Opening ${formatMoney(data.openingBalance)}`,
        `Closing ${formatMoney(data.closingBalance)}`,
      ].join('\n'),
    }).catch(() => undefined);
  };
  return { exportPdf, shareText, exporting, exportError };
}
