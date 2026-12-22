import { useState } from 'react';
import { Redirect, Stack, useRouter } from 'expo-router';
import { ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import {
  BarChart3,
  Boxes,
  Building2,
  LayoutGrid,
  Search,
  TrendingUp,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useLookup } from '../useLookup';
import { Text, FONT_SCALE_CAP } from '../../components/ui/text';
import { useColors } from '../../theme/ThemeProvider';
import { EntityRow, HeaderIcon, SectionHeader, type ReportTile } from '../../kit';
import { Pressable } from '../../ui/Pressable';
import { cn } from '../../lib/utils';
import { categoryName, reportSections, searchReports, tileTitle, type SectionKey } from '../../reports/reports-hub';
import { usePinnedReports } from '../../reports/usePinnedReports';

const sectionIcons: Record<SectionKey, LucideIcon> = {
  sales: TrendingUp,
  money: Wallet,
  customers: Users,
  suppliers: Building2,
  stock: Boxes,
  more: LayoutGrid,
};

/**
 * Reports hub: the pinned four on top, then Sales · Money · Customers ·
 * Suppliers · Stock as sideways tile rows. Search sits behind a header icon.
 * Descriptions live inside each report (its ⓘ), not on the tiles.
 */
export function ReportsScreen() {
  const { session } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const [searching, setSearching] = useState(false),
    [search, setSearch] = useState('');
  const pinned = usePinnedReports();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const open = (id: string) => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id } });
  if (!session.can('reports.read')) return <Redirect href="/(tabs)/more" />;
  const results = searchReports(search);

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Reports',
          headerRight: () => (
            <HeaderIcon
              label={searching ? 'Close search' : 'Search reports'}
              icon={searching ? X : Search}
              onPress={() => {
                setSearching((value) => !value);
                setSearch('');
              }}
            />
          ),
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 pb-10 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
      >
        {searching ? (
          <View className="mx-4 h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              testID="reports-search"
              accessibilityLabel="Search reports"
              autoFocus
              value={search}
              onChangeText={setSearch}
              placeholder="Report name"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
        ) : null}

        {searching && search.trim() ? (
          results.length ? (
            <View className="mx-4 overflow-hidden rounded-2xl border border-border bg-card">
              {results.map((report, index) => (
                <View key={report.id} className={index ? 'border-t border-border' : undefined}>
                  <EntityRow icon={BarChart3} name={tileTitle(report)} meta={report.title === tileTitle(report) ? categoryName(report.category) : report.title} onPress={() => open(report.id)} />
                </View>
              ))}
            </View>
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">No reports match</Text>
          )
        ) : (
          <>
            <View className="gap-2.5 px-4">
              <SectionHeader title="Pinned" />
              <TileGrid columns={wide ? 4 : 2} tiles={pinned.map((tile) => ({ ...tile, key: tile.key }))} />
            </View>
            {reportSections().map((section) => (
              <View key={section.key} testID={`reports-${section.key}`} className="gap-2.5 px-4">
                <SectionHeader title={section.title} />
                <TileGrid
                  columns={wide ? 3 : 2}
                  tiles={section.reports.map((report) => ({
                    key: `${section.key}-${report.id}`,
                    title: tileTitle(report),
                    icon: sectionIcons[section.key],
                    onPress: () => open(report.id),
                  }))}
                />
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </>
  );
}

/**
 * Every report in a section, visible by scrolling down only: compact tiles
 * (icon + name up to 2 lines, about 64 px) in 2 columns, 3 or 4 when wide.
 */
function TileGrid({ tiles, columns }: { tiles: ReportTile[]; columns: number }) {
  const colors = useColors();
  return (
    <View className="flex-row flex-wrap" style={{ marginHorizontal: -4 }}>
      {tiles.map((tile) => {
        const Icon = tile.icon;
        return (
          <View key={tile.key} style={{ width: `${100 / columns}%`, padding: 4 }}>
            <Pressable
              testID={`report-${tile.key}`}
              accessibilityRole="button"
              accessibilityLabel={tile.figure ? `${tile.title}, ${tile.figure}` : tile.title}
              onPress={tile.onPress}
              className={cn('min-h-16 flex-row items-center gap-2.5 rounded-2xl border border-border bg-card px-3 py-2.5 active:bg-muted')}
            >
              <View className="h-9 w-9 items-center justify-center rounded-xl bg-muted">
                <Icon size={18} color={colors.foreground} />
              </View>
              <View className="min-w-0 flex-1">
                {tile.figure ? (
                  <Text numberOfLines={1} className="font-sans-bold text-[15px]" style={{ fontVariant: ['tabular-nums'] }}>
                    {tile.figure}
                  </Text>
                ) : null}
                <Text numberOfLines={2} className="font-sans-semibold text-[13px] leading-4">
                  {tile.title}
                </Text>
              </View>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
