import { collectionMonthQuery, currentBusinessMonth, isCollectionReport, monthLabel, shiftReportMonth } from '@shared/report-month';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, RefreshControl, ScrollView, Share, View } from 'react-native';
import type { ScrollView as ScrollViewType } from 'react-native';
import { ChevronLeft, ChevronRight, CloudDownload, FileDown, Info, Share2, Upload } from 'lucide-react-native';
import { reportColumns, summaryFor } from '@shared/report-columns';
import { REPORT_CATALOG, isPhoneCostReport } from '@shared/report-catalog';
import { projectCostVisibility } from '@shared/cost-visibility';
import { formatDateTime } from '@shared/money-format';
import { useOutbox } from '../../offline/useOutbox';
import { OutboxStatus } from '../../offline/OutboxStatus';
import { enqueueCloudReport } from '../../offline/outbox-runtime';
import { FIRST_FIGURES, reportKey } from '../../offline/cloud-figures';
import { FigureUpdated } from '../../offline/figure-ui';
import { Text } from '../../components/ui/text';
import { ReportTable } from '../../reports/ReportTable';
import { ReportChart } from '../../reports/ReportChart';
import { exportReportPdf } from '../../reports/report-pdf';
import { reportTitle } from '../../reports/reports-hub';
import { chartFor, countLabel, drillTarget, orderColumns, periodPills, totalsRow } from '../../reports/report-detail-model';
import { getReport, type ReportFilters } from '../../api/reports-api';
import { useLookup } from '../useLookup';
import { humanLabel, monthRange } from '../filters';
import {
  BottomSheet,
  ChoiceChip,
  Collapsible,
  DateField,
  EntityRowSkeleton,
  HeaderIcon,
  InlineError,
  PlainRows,
  PrimaryButton,
  RowGroup,
  displayRange,
} from '../../kit';

type Period = ReportFilters['period'];

/** The last 12 months, newest first (the two older monthly reports). */
function recentMonths(today = new Date()) {
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth() - index, 1);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    return { value, label: date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) };
  });
}

/** Slice name for the shared column definitions. */
function sliceOf(definition: (typeof REPORT_CATALOG)[number]) {
  if (definition.kind === 'legacy-debts') return 'monthly-debts';
  if (definition.kind === 'legacy-activity') return 'monthly-activity';
  return 'slice' in definition ? String(definition.slice) : '';
}

const otherPeriods: Partial<Record<Period, string>> = { lastMonth: 'Last month' };

/** "1 Sep–30 Nov": the range without spaces, so the pill fits at 360 dp. */
const compactRange = (from: string, to: string) => displayRange(from, to).replace(' – ', '–');

/**
 * One report: sticky period pills, the PC's headline and up to 4 figures,
 * one chart where the PC sends a series, then its table (sticky first
 * column, sort, totals, tap a row to open it). PDF and Share in the header;
 * the description sits behind (i). The two older monthly reports load every
 * page, so the table and the PDF are complete.
 */
export function ReportDetailScreen() {
  const { id = '', requestId } = useLocalSearchParams<{ id: string; requestId?: string }>(),
    { client, key, session } = useLookup(),
    router = useRouter();
  const definition = REPORT_CATALOG.find((report) => report.id === id && !isPhoneCostReport(report.id));
  const months = recentMonths();
  const monthlyCollection = isCollectionReport(id);
  const [range, setRange] = useState(monthRange),
    [period, setPeriod] = useState<Period>('thisMonth'),
    [month, setMonth] = useState(() => monthlyCollection ? currentBusinessMonth() : months[0]!.value),
    [exporting, setExporting] = useState(false),
    [about, setAbout] = useState(false),
    [rangeOpen, setRangeOpen] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [draft, setDraft] = useState(range);
  const filters = monthlyCollection ? { ...collectionMonthQuery(month), month } : { period, ...range, month };
  const outbox = useOutbox(false, session.mode === 'cloud');
  const [requested, setRequested] = useState<{ id: string; key: string } | undefined>(),
    [requesting, setRequesting] = useState(false),
    [requestError, setRequestError] = useState('');
  const restored = useRef('');
  const pillRow = useRef<ScrollViewType>(null);
  const matching = outbox.data?.find((row) => {
    if (row.archived || row.type !== 'report.request' || row.branch_id !== session.branch.selected?.id) return false;
    try {
      const payload = JSON.parse(row.payload);
      return payload.reportId && reportKey(payload.reportId, payload.filters) === reportKey(id, filters);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!requestId || restored.current === requestId) return;
    const row = outbox.data?.find((row) => row.id === requestId);
    if (!row) return;
    try {
      const payload = JSON.parse(row.payload);
      setPeriod(payload.filters.period);
      if (payload.filters.month) setMonth(payload.filters.month);
      else if (monthlyCollection && payload.filters.from) setMonth(payload.filters.from.slice(0, 7));
      if (payload.filters.from && payload.filters.to) setRange({ from: payload.filters.from, to: payload.filters.to });
      restored.current = requestId;
    } catch {}
  }, [requestId, outbox.data, monthlyCollection]);
  const legacy = Boolean(definition?.kind.startsWith('legacy'));
  const report = useQuery({
    queryKey: key('report', { id, ...filters }),
    queryFn: async () => {
      const first = await getReport(client, definition!, filters, 1);
      if (session.mode === 'cloud' || !legacy || !first.pagination || first.pagination.totalPages <= 1) return first;
      // Older monthly reports are paged on the PC; gather every page (max 40).
      const items = [...((first.items ?? first.rows ?? []) as Record<string, unknown>[])];
      for (let page = 2; page <= Math.min(first.pagination.totalPages, 40); page++) {
        const next = await getReport(client, definition!, filters, page);
        items.push(...((next.items ?? next.rows ?? []) as Record<string, unknown>[]));
      }
      return { ...first, items, rows: undefined };
    },
    enabled: Boolean(definition) && session.can('reports.read'),
  });
  // refetch is stable across renders (the query object is not), so it is the dependency.
  const { refetch: refetchReport } = report;
  useEffect(() => {
    if (session.mode === 'cloud' && matching?.local_status === 'applied') void refetchReport();
  }, [session.mode, matching?.local_status, matching?.id, refetchReport]);
  if (!session.can('reports.read')) return <Redirect href="/(tabs)/more" />;
  if (!definition) return <Redirect href="/(tabs)/more/reports" />;

  const slice = sliceOf(definition);
  const automaticSnapshot = !monthlyCollection && ((definition.kind === 'rows' && ['today', 'thisMonth'].includes(period)) || (legacy && month === months[0]!.value));
  // Identity first, main figures next, references last (phone order; PC data unchanged).
  const columns = orderColumns(slice, reportColumns(slice));
  const data = projectCostVisibility(report.data);
  const rows = (data?.rows ?? data?.items) as Record<string, unknown>[] | undefined;
  const summary = data?.summary as Record<string, unknown> | undefined;
  const figures = summaryFor(slice, summary);
  const hero = figures.find((figure) => figure.money) ?? figures[0];
  const tiles = figures.filter((figure) => figure !== hero).slice(0, 4);
  const title = reportTitle(id);
  const periodLabel = monthlyCollection ? monthLabel(month) : legacy
    ? (months.find((item) => item.value === month)?.label ?? month)
    : period === 'custom'
      ? compactRange(range.from, range.to)
      : (periodPills.find((item) => item.value === period)?.label ?? otherPeriods[period] ?? '');
  const tabular = columns.length > 0 && Array.isArray(rows);
  const chart = data && !data.cloudMissing && !data.tooLarge ? chartFor(slice, rows, summary) : null;
  const totals = tabular ? totalsRow(columns, summary) : null;
  const cloud = session.mode === 'cloud';

  const exportPdf = async () => {
    if (!rows) return;
    setExporting(true);
    try {
      await exportReportPdf({
        title: definition.title,
        period: periodLabel,
        branch: session.branch.selected?.name ?? '',
        summary: figures,
        columns,
        rows,
        generatedAt: cloud && data?.cloudSnapshot ? new Date((data.cloudSnapshot as { updatedAt: string }).updatedAt) : new Date(),
      });
    } catch (error) {
      Alert.alert('Could not export', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setExporting(false);
    }
  };
  const share = () => {
    void Share.share({
      message: [title, `${periodLabel} · ${session.branch.selected?.name ?? ''}`, ...figures.map((figure) => `${figure.label}: ${figure.text}`)].join('\n'),
    }).catch(() => undefined);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerRight: () => (
            <>
              <HeaderIcon label="About this report" icon={Info} onPress={() => setAbout(true)} />
              <HeaderIcon label="Export" icon={Upload} onPress={() => setExportOpen(true)} busy={exporting} disabled={!figures.length && !rows?.length} />
            </>
          ),
        }}
      />
      <View className="flex-1 bg-background">
        {/* Sticky period pills */}
        <View className="border-b border-border bg-background">
          <ScrollView ref={pillRow} horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4 py-2.5">
            {monthlyCollection ? <View className="flex-row items-center gap-2">
              <HeaderIcon label="Previous month" icon={ChevronLeft} onPress={() => setMonth(shiftReportMonth(month, -1))} />
              <Text accessibilityLiveRegion="polite" className="font-sans-semibold text-sm">{monthLabel(month)}</Text>
              <HeaderIcon label="Next month" icon={ChevronRight} disabled={month >= currentBusinessMonth()} onPress={() => setMonth(shiftReportMonth(month, 1))} />
            </View> : legacy
              ? months.map((item) => <ChoiceChip key={item.value} label={item.label} selected={month === item.value} onPress={() => setMonth(item.value)} />)
              : [
                  ...periodPills.map((item) => (
                    <View
                      key={item.value}
                      onLayout={(event) => {
                        // Keep the selected pill in view (Custom grows to show its dates).
                        if (item.value === period) pillRow.current?.scrollTo({ x: Math.max(0, event.nativeEvent.layout.x - 16), animated: true });
                      }}
                    >
                    <ChoiceChip
                      label={item.value === 'custom' && period === 'custom' ? compactRange(range.from, range.to) : item.label}
                      selected={period === item.value}
                      onPress={() => {
                        if (item.value === 'custom') {
                          setDraft(range);
                          setRangeOpen(true);
                        } else setPeriod(item.value);
                      }}
                    />
                    </View>
                  )),
                  ...(otherPeriods[period] ? [<ChoiceChip key={period} label={otherPeriods[period]!} selected />] : []),
                ]}
          </ScrollView>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pb-10 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 900, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={report.isRefetching} onRefresh={() => void report.refetch()} />}
        >
          <FigureUpdated at={(data?.cloudSnapshot as { updatedAt?: string } | undefined)?.updatedAt} />
          {report.isError ? <InlineError message={report.error?.message ?? 'Report not loaded'} onRetry={() => void report.refetch()} /> : null}
          {report.isPending ? (
            <RowGroup>
              <EntityRowSkeleton count={4} />
            </RowGroup>
          ) : null}

          {cloud && Boolean(data?.cloudMissing) ? (
            <Text className="text-sm text-muted-foreground">{automaticSnapshot ? FIRST_FIGURES : 'Request this period from the shop PC'}</Text>
          ) : null}
          {data?.tooLarge ? <InlineError message="Open this report on the shop Wi-Fi or request it." /> : null}
          {cloud && (Boolean(data?.cloudMissing) || Boolean(data?.tooLarge)) ? (
            <View className="flex-row">
              <PrimaryButton
                label="Request from the shop PC"
                icon={CloudDownload}
                loading={requesting}
                disabled={Boolean(matching)}
                onPress={() => {
                  setRequesting(true);
                  setRequestError('');
                  void enqueueCloudReport(id, filters)
                    .then((row) => setRequested({ id: row.id, key: reportKey(id, filters) }))
                    .catch((error) => setRequestError(error.message))
                    .finally(() => setRequesting(false));
                }}
              />
            </View>
          ) : null}
          {requestError ? <InlineError message={requestError} /> : null}
          {cloud && (matching?.id || requested?.key === reportKey(id, filters)) ? <OutboxStatus id={matching?.id ?? requested!.id} /> : null}

          {data && hero ? (
            <View testID="report-headline" className="gap-3">
              <View className="gap-0.5 rounded-3xl border border-border bg-card p-4">
                <Text className="text-[13px] text-muted-foreground">{hero.label}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit className="font-sans-extrabold text-4xl" style={{ fontVariant: ['tabular-nums'], lineHeight: 44 }}>
                  {hero.text}
                </Text>
                <Text className="text-xs text-muted-foreground">{[periodLabel, rows ? countLabel(slice, rows.length) : undefined].filter(Boolean).join(' · ')}</Text>
              </View>
              {tiles.length ? (
                <View className="flex-row flex-wrap" style={{ marginHorizontal: -4 }}>
                  {tiles.map((figure) => (
                    <View key={figure.label} style={{ width: '50%', padding: 4 }}>
                      <View className="min-h-16 justify-center gap-0.5 rounded-2xl border border-border bg-card px-3 py-2.5">
                        <Text numberOfLines={1} adjustsFontSizeToFit className="font-sans-bold text-lg" style={{ fontVariant: ['tabular-nums'] }}>
                          {figure.text}
                        </Text>
                        <Text numberOfLines={2} className="text-xs text-muted-foreground">
                          {figure.label}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {chart ? <ReportChart chart={chart} /> : null}

          {data && tabular ? (
            rows!.length ? (
              <ReportTable
                columns={columns}
                rows={rows!}
                totals={totals}
                canOpen={(row) => Boolean(drillTarget(columns, row))}
                onRow={(row) => {
                  const target = drillTarget(columns, row);
                  if (target) router.push({ pathname: target.pathname, params: { id: target.id } });
                }}
              />
            ) : (
              <View className="items-center rounded-2xl border border-border bg-card p-6">
                <Text className="text-sm text-muted-foreground">Nothing in this period</Text>
              </View>
            )
          ) : null}

          {/* Review and analysis reports have no table: the PC's figures, one section per block. */}
          {data && !data.cloudMissing && !data.tooLarge && !tabular ? <FigureSections data={(summary ?? data) as Record<string, unknown>} /> : null}
        </ScrollView>
      </View>

      <BottomSheet visible={exportOpen} onClose={() => setExportOpen(false)} title="Export">
        <View className="flex-row gap-3">
          <PrimaryButton
            label="Share"
            icon={Share2}
            variant="outline"
            disabled={!figures.length}
            onPress={() => {
              setExportOpen(false);
              share();
            }}
          />
          {tabular ? (
            <PrimaryButton
              testID="export-pdf"
              label="PDF"
              icon={FileDown}
              disabled={!rows?.length}
              loading={exporting}
              onPress={() => {
                setExportOpen(false);
                void exportPdf();
              }}
            />
          ) : null}
        </View>
      </BottomSheet>

      <BottomSheet visible={about} onClose={() => setAbout(false)} title={title}>
        <Text className="text-sm leading-5">{definition.description}</Text>
      </BottomSheet>

      <BottomSheet
        visible={rangeOpen}
        onClose={() => setRangeOpen(false)}
        title="Custom dates"
        footer={
          <PrimaryButton
            label="Apply"
            disabled={!draft.from || !draft.to || draft.from > draft.to}
            onPress={() => {
              setRange(draft);
              setPeriod('custom');
              setRangeOpen(false);
            }}
          />
        }
      >
        <View className="flex-row flex-wrap gap-2">
          <DateField label="From" value={draft.from} onChange={(from) => setDraft((current) => ({ ...current, from }))} />
          <DateField label="To" value={draft.to} onChange={(to) => setDraft((current) => ({ ...current, to }))} />
        </View>
        {draft.from > draft.to ? <Text className="pt-2 text-xs text-red-700">From must be before To</Text> : null}
      </BottomSheet>
    </>
  );
}

const SKIP = new Set(['cloudSnapshot', 'cloudMissing', 'tooLarge', 'branchId', 'branchName', 'id']);
const scalar = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  if (typeof value === 'object') return null;
  return String(value);
};

/** The PC's figures for reports without a table: one collapsible section per block, one level deep. */
function FigureSections({ data }: { data: Record<string, unknown> }) {
  const top = Object.entries(data).filter(([name, value]) => !SKIP.has(name) && scalar(value) !== null);
  const blocks = Object.entries(data).filter(([name, value]) => !SKIP.has(name) && value && typeof value === 'object' && !Array.isArray(value));
  const lists = Object.entries(data).filter(([name, value]) => !SKIP.has(name) && Array.isArray(value));
  return (
    <View className="gap-3">
      {top.length ? <PlainRows rows={top.map(([name, value]) => [humanLabel(name), scalar(value)])} /> : null}
      {blocks.map(([name, value], index) => (
        <Collapsible key={name} title={humanLabel(name)} defaultOpen={index === 0}>
          <PlainRows
            rows={Object.entries(value as Record<string, unknown>)
              .filter(([key]) => !SKIP.has(key))
              .map(([key, inner]) => [humanLabel(key), scalar(inner) ?? (Array.isArray(inner) ? `${inner.length} items` : null)])}
          />
        </Collapsible>
      ))}
      {lists.length ? <PlainRows rows={lists.map(([name, value]) => [humanLabel(name), `${(value as unknown[]).length} items`])} /> : null}
    </View>
  );
}
