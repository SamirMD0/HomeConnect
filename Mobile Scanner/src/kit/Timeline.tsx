import { View, useWindowDimensions } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, Circle } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { displayDate } from './dates';

export type TimelineEntry = {
  id: string;
  /** Business date, `YYYY-MM-DD` (or ISO). */
  date: string;
  title: string;
  /** Short extra: "Invoice 1042", "Cash". */
  meta?: string;
  /** Formatted by the PC/shared formatter. */
  amount: string;
  /** in = money in (green), out = new debt or money out. */
  direction?: 'in' | 'out' | 'none';
  /** Running balance as sent by the PC. Never computed here. */
  balance?: string;
  onPress?: () => void;
};

/** `2026-11` -> "November 2026". */
export function monthLabel(key: string) {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

/** Entries grouped by month, newest month first, keeping the given order inside a month. */
export function groupByMonth(entries: TimelineEntry[]) {
  const groups = new Map<string, TimelineEntry[]>();
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups].sort(([a], [b]) => b.localeCompare(a));
}

/** Day of an entry, in the redesign's one date format. */
const dayLabel = (date: string) => displayDate(date);

/**
 * One-line ledger entries grouped by month: date, what, amount, and the PC's
 * running balance on the right. Opening/closing balances pin top and bottom.
 */
export function Timeline({
  entries,
  opening,
  closing,
  empty = 'No activity yet',
}: {
  entries: TimelineEntry[];
  opening?: { label: string; value: string };
  closing?: { label: string; value: string };
  empty?: string;
}) {
  const showBalance = entries.some((entry) => entry.balance !== undefined);
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {opening ? <PinnedBalance label={opening.label} value={opening.value} /> : null}
      {entries.length === 0 ? (
        <Text className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</Text>
      ) : (
        groupByMonth(entries).map(([month, rows]) => (
          <View key={month}>
            <MonthHeader month={month} balance={showBalance} />
            {rows.map((entry, index) => (
              <TimelineRow key={entry.id} entry={entry} first={index === 0} />
            ))}
          </View>
        ))
      )}
      {closing ? <PinnedBalance label={closing.label} value={closing.value} strong /> : null}
    </View>
  );
}

/** Month divider ("November 2026 · Balance"); sticky in a SectionList. */
export function MonthHeader({ month, balance }: { month: string; balance?: boolean }) {
  const { width } = useWindowDimensions();
  return (
    <View className="flex-row items-center justify-between bg-muted px-4 py-1.5">
      <Text className="font-sans-semibold text-xs text-muted-foreground">{monthLabel(month)}</Text>
      {balance ? <Text className="font-sans-semibold text-xs text-muted-foreground">{width < 400 ? 'Balance' : 'Amount · balance'}</Text> : null}
    </View>
  );
}

/**
 * One ledger entry. Under ~400 dp it uses two lines (description + amount,
 * then date + balance) so the description keeps its room.
 */
export function TimelineRow({ entry, first }: { entry: TimelineEntry; first?: boolean }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const compact = width < 400;
  const Icon = entry.direction === 'in' ? ArrowDownLeft : entry.direction === 'out' ? ArrowUpRight : Circle;
  const color = entry.direction === 'in' ? colors['emerald-600'] : entry.direction === 'out' ? colors['slate-600'] : colors['slate-400'];
  const amount = (
    <Text
      numberOfLines={1}
      className={cn('shrink-0 font-sans-semibold text-sm', entry.direction === 'in' ? 'text-emerald-700' : 'text-foreground')}
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {entry.direction === 'in' ? `−${entry.amount}` : entry.amount}
    </Text>
  );
  const label = [dayLabel(entry.date), entry.title, entry.amount, entry.balance && `balance ${entry.balance}`].filter(Boolean).join(', ');
  if (compact)
    return (
      <Pressable
        disabled={!entry.onPress}
        onPress={entry.onPress}
        accessibilityRole={entry.onPress ? 'button' : 'text'}
        accessibilityLabel={label}
        className={cn('min-h-14 flex-row gap-2.5 bg-card px-4 py-2.5', !first && 'border-t border-border', entry.onPress && 'active:bg-muted')}
      >
        <View className="pt-1">
          <Icon size={14} color={color} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-start gap-3">
            <Text numberOfLines={2} className="min-w-0 flex-1 text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
              {entry.title}
            </Text>
            {amount}
          </View>
          <View className="flex-row items-center gap-3">
            <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
              {entry.meta ? `${dayLabel(entry.date)} · ${entry.meta}` : dayLabel(entry.date)}
            </Text>
            {entry.balance !== undefined ? (
              <Text numberOfLines={1} className="shrink-0 text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                {entry.balance}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  return (
    <Pressable
      disabled={!entry.onPress}
      onPress={entry.onPress}
      accessibilityRole={entry.onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      className={cn('min-h-12 flex-row items-center gap-2.5 bg-card px-4 py-2', !first && 'border-t border-border', entry.onPress && 'active:bg-muted')}
    >
      <Text numberOfLines={1} className="w-[54px] text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
        {dayLabel(entry.date)}
      </Text>
      <Icon size={14} color={color} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {entry.title}
          {entry.meta ? <Text className="text-sm text-muted-foreground">{` · ${entry.meta}`}</Text> : null}
        </Text>
      </View>
      <View className="max-w-[48%] items-end">
        {amount}
        {entry.balance !== undefined ? (
          <Text numberOfLines={1} className="text-[11px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
            {entry.balance}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Opening (top) or closing (bottom, tinted) balance line. */
export function PinnedBalance({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className={cn('flex-row items-center justify-between bg-card px-4 py-2.5', strong ? 'border-t border-border bg-brand-50' : 'border-b border-border')}>
      <Text className="font-sans-semibold text-sm text-muted-foreground">{label}</Text>
      <Text className={cn('font-sans-bold text-sm', strong && 'text-brand-700')} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
}
