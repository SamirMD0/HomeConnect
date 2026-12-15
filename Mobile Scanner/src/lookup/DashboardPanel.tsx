import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { CalendarRange } from 'lucide-react-native';
import { formatBusinessDate } from '@shared/money-format';
import { FigureUpdated } from '../offline/figure-ui';
import { FIRST_FIGURES } from '../offline/cloud-figures';
import { getDashboard, type DashboardFilters } from '../api/dashboard-api';
import { useLookup } from './useLookup';
import { RangeFilter } from './FilterControls';
import { monthRange } from './filters';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, ChoiceChip, InlineError, KpiStrip, SectionHeader } from '../kit';
import { numberRows, showsRange } from '../screens/home-model';

type Period = DashboardFilters['range'];
const quick: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];
const longer: { value: Period; label: string }[] = [
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
  { value: 'custom', label: 'Custom' },
];

/**
 * "Your numbers": the PC dashboard figures for a period, as KPI tiles.
 * Quarter, year and custom dates sit in a sheet (shop Wi-Fi only; the cloud
 * copy holds today, week and month).
 */
export function DashboardPanel({ refreshRevision, hidden }: { refreshRevision: number; hidden: boolean }) {
  const colors = useColors();
  const { client, key, session } = useLookup();
  const router = useRouter();
  const [range, setRange] = useState(monthRange),
    [period, setPeriod] = useState<Period>('today'),
    [sheet, setSheet] = useState(false);
  const filters: DashboardFilters = {
    range: period,
    ...(period === 'custom' ? range : {}),
    includeArchived: false,
  };
  const dashboard = useQuery({
    queryKey: key('dashboard', filters),
    queryFn: () => getDashboard(client, filters),
  });
  const { refetch } = dashboard;
  useEffect(() => {
    if (refreshRevision > 0) void refetch();
  }, [refreshRevision, refetch]);
  const isQuick = quick.some((item) => item.value === period);
  const longerLabel = longer.find((item) => item.value === period)?.label;
  const data = dashboard.data && !dashboard.data.cloudMissing ? dashboard.data : undefined;
  const rows = data ? numberRows(data.data.kpis, hidden, session.mode === 'cloud') : undefined;
  return (
    <View className="gap-3">
      <SectionHeader title="Your numbers" />
      <View className="flex-row flex-wrap items-center gap-2">
        {quick.map((item) => (
          <ChoiceChip key={item.value} label={item.label} selected={period === item.value} onPress={() => setPeriod(item.value)} />
        ))}
        {session.mode !== 'cloud' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More periods"
            onPress={() => setSheet(true)}
            className={`h-10 flex-row items-center gap-1.5 rounded-full border px-3 ${isQuick ? 'border-border bg-card' : 'border-foreground bg-foreground'} active:opacity-80`}
          >
            <CalendarRange size={16} color={isQuick ? colors.foreground : colors.background} />
            {!isQuick ? <Text className="font-sans-semibold text-sm text-background">{longerLabel}</Text> : null}
          </Pressable>
        ) : null}
      </View>
      {dashboard.isError ? (
        <InlineError message="Numbers not loaded" onRetry={() => void refetch()} />
      ) : dashboard.data?.cloudMissing ? (
        <Text className="text-sm text-muted-foreground">{FIRST_FIGURES}</Text>
      ) : !rows ? (
        <KpiStrip items={[0, 1, 2].map((index) => ({ key: `loading-${index}`, label: ' ', value: undefined }))} />
      ) : (
        rows.map((row) => (
          <KpiStrip
            key={row.map((tile) => tile.key).join('-')}
            items={row.map((tile) => ({
              key: tile.key,
              label: tile.label,
              value: tile.value,
              tone: tile.tone,
              onPress: tile.href ? () => router.push(tile.href as never) : undefined,
            }))}
          />
        ))
      )}
      {data && showsRange(period) ? (
        <Text className="text-xs text-muted-foreground">
          {formatBusinessDate(data.meta.range.from)} – {formatBusinessDate(data.meta.range.to)}
        </Text>
      ) : null}
      <FigureUpdated at={dashboard.data?.cloudSnapshot?.updatedAt} />
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="Period">
        <View className="gap-4">
          <View className="flex-row flex-wrap gap-2">
            {longer.map((item) => (
              <ChoiceChip
                key={item.value}
                label={item.label}
                selected={period === item.value}
                onPress={() => {
                  setPeriod(item.value);
                  if (item.value !== 'custom') setSheet(false);
                }}
              />
            ))}
          </View>
          {period === 'custom' ? <RangeFilter value={range} onChange={setRange} /> : null}
        </View>
      </BottomSheet>
    </View>
  );
}
