import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react-native';
import {
  cellFor,
  columnWidth,
  reportRowKey,
  type CellTone,
  type ReportColumnSpec,
} from '@shared/report-columns';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { PrimaryButton } from '../kit';
import { nextSort, sortRows, type SortState } from './report-detail-model';

const toneClass: Record<CellTone, string> = {
  good: 'text-emerald-700',
  bad: 'text-red-700',
  warn: 'text-amber-800',
  info: 'text-brand-700',
};
const PAGE = 50;
const HEADER_H = 44;
const ROW_H = 52;

type Row = Record<string, unknown>;

/**
 * The PC's columns as a table: the first column stays put while the rest
 * scroll sideways; tap a header to sort; zebra rows; the PC's totals pinned
 * under the rows; a row with a customer, supplier or product opens it.
 * Long reports show 50 rows at a time.
 */
export function ReportTable({
  columns,
  rows,
  totals,
  onRow,
  canOpen,
}: {
  columns: ReportColumnSpec[];
  rows: Row[];
  /** Cells of the pinned totals row (the PC's summary), if any. */
  totals?: string[] | null;
  /** Opens a row's profile (customer, supplier or product). */
  onRow?: (row: Row) => void;
  /** Whether a row carries something to open. */
  canOpen?: (row: Row) => boolean;
}) {
  const colors = useColors();
  const [shown, setShown] = useState(PAGE),
    [sort, setSort] = useState<SortState>(null),
    [pressed, setPressed] = useState<string | null>(null);
  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const visible = sorted.slice(0, shown);
  const [first, ...rest] = columns;
  if (!first) return null;
  const restWidth = rest.reduce((sum, column) => sum + columnWidth(column), 0);
  const firstWidth = Math.max(columnWidth(first), 120);

  const header = (column: ReportColumnSpec, index: number) => {
    const active = sort?.column === index;
    const Arrow = sort?.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <Pressable
        key={`h-${column.label}`}
        accessibilityRole="button"
        accessibilityLabel={`Sort by ${column.label}`}
        accessibilityState={{ selected: active }}
        onPress={() => setSort(nextSort(sort, index, Boolean(column.numeric)))}
        style={{ width: index === 0 ? firstWidth : columnWidth(column), height: HEADER_H }}
        className={cn('flex-row items-center gap-1 px-3 active:bg-muted', column.numeric && 'justify-end')}
      >
        <Text numberOfLines={2} className={cn('shrink font-sans-semibold text-xs', active ? 'text-foreground' : 'text-muted-foreground', column.numeric && 'text-right')}>
          {column.label}
        </Text>
        {active ? <Arrow size={12} color={colors.foreground} /> : null}
      </Pressable>
    );
  };

  const cell = (column: ReportColumnSpec, row: Row, index: number, key: string) => {
    const value = cellFor(column, row);
    return (
      <View key={key} style={{ width: index === 0 ? firstWidth : columnWidth(column), height: ROW_H }} className="justify-center px-3">
        <Text
          numberOfLines={2}
          style={column.numeric ? { fontVariant: ['tabular-nums'] } : { writingDirection: 'auto', textAlign: 'left' }}
          className={cn(
            'text-[13px] text-foreground',
            column.numeric && 'text-right font-sans-semibold',
            value.tone && toneClass[value.tone],
            value.tone && !column.numeric && 'font-sans-semibold'
          )}
        >
          {value.text}
        </Text>
      </View>
    );
  };

  const rowClass = (index: number, key: string) =>
    cn('flex-row border-t border-border', index % 2 === 1 ? 'bg-muted/60' : 'bg-card', pressed === key && 'bg-brand-50');

  const openable = (row: Row) => Boolean(onRow) && (canOpen ? canOpen(row) : true);
  const pressRow = (row: Row, key: string) => () => {
    if (!onRow || !openable(row)) return;
    setPressed(key);
    onRow(row);
    setTimeout(() => setPressed(null), 300);
  };

  return (
    <View testID="report-table" className="overflow-hidden rounded-2xl border border-border bg-card">
      <View className="flex-row">
        {/* Sticky first column */}
        <View style={{ width: firstWidth }} className="border-r border-border">
          <View className="bg-muted">{header(first, 0)}</View>
          {visible.map((row, index) => {
            const key = reportRowKey(row, index);
            return (
              <Pressable key={key} accessibilityRole={openable(row) ? 'button' : undefined} disabled={!openable(row)} onPress={pressRow(row, key)} className={rowClass(index, key)}>
                <View className="flex-row items-center" style={{ width: firstWidth }}>
                  <View className="min-w-0 flex-1">{cell(first, row, 0, `f-${key}`)}</View>
                </View>
              </Pressable>
            );
          })}
          {totals ? (
            <View style={{ height: ROW_H }} className="justify-center border-t-2 border-border bg-muted px-3">
              <Text className="font-sans-bold text-[13px]">{totals[0]}</Text>
            </View>
          ) : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar className="flex-1">
          <View style={{ width: Math.max(restWidth, 160) }}>
            <View className="flex-row bg-muted">{rest.map((column, index) => header(column, index + 1))}</View>
            {visible.map((row, index) => {
              const key = reportRowKey(row, index);
              return (
                <Pressable
                  key={key}
                  accessible
                  accessibilityRole={openable(row) ? 'button' : undefined}
                  accessibilityLabel={columns.map((column) => `${column.label} ${cellFor(column, row).text}`).join(', ')}
                  disabled={!openable(row)}
                  onPress={pressRow(row, key)}
                  className={rowClass(index, key)}
                >
                  {rest.map((column, columnIndex) => cell(column, row, columnIndex + 1, `${key}-${column.label}`))}
                </Pressable>
              );
            })}
            {totals ? (
              <View className="flex-row border-t-2 border-border bg-muted">
                {rest.map((column, index) => (
                  <View key={`t-${column.label}`} style={{ width: columnWidth(column), height: ROW_H }} className="justify-center px-3">
                    <Text numberOfLines={1} className="text-right font-sans-bold text-[13px]" style={{ fontVariant: ['tabular-nums'] }}>
                      {totals[index + 1]}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>
      {rows.length > shown || (onRow && rows.some(openable)) ? (
        <View className="flex-row items-center justify-between gap-2 border-t border-border px-3 py-2">
          <Text className="text-xs text-muted-foreground">
            {rows.length > shown ? `${shown} of ${rows.length}` : 'Tap a row to open it'}
          </Text>
          {rows.length > shown ? (
            <View className="w-36 flex-row">
              <PrimaryButton label="Show more" variant="outline" onPress={() => setShown((value) => value + PAGE)} />
            </View>
          ) : onRow ? (
            <ChevronRight size={16} color={colors['slate-400']} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
