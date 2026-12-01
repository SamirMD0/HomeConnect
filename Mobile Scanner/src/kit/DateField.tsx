import { useState } from 'react';
import { View } from 'react-native';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { BottomSheet } from './BottomSheet';
import { ChoiceChip } from './StatusChips';
import { PrimaryButton } from './Layout';
import { displayDate } from './dates';
import { addDays, monthGrid, monthTitle, parseIso, shiftMonth } from './calendar';

const todayIso = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export type DateQuick = 'past' | 'future';

/**
 * A date as a chip ("Date 30 Nov", "Due none") that opens the date sheet.
 * The value stays the `YYYY-MM-DD` string the PC expects; empty = no date.
 */
export function DateField({
  label,
  value,
  onChange,
  optional = false,
  quick = 'past',
  disabled,
  testID,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Offers "No date" and shows "none" when empty. */
  optional?: boolean;
  quick?: DateQuick;
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const shown = value ? displayDate(value) : optional ? 'none' : 'Choose';
  return (
    // One box, so the sheet never takes a slot in a row of chips.
    <View>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown}, change`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        className={cn('min-h-12 flex-row items-center gap-1.5 rounded-2xl bg-muted px-3 active:opacity-80', disabled && 'opacity-50')}
      >
        <CalendarDays size={18} color={colors['slate-500']} />
        <Text numberOfLines={1} className="text-sm text-muted-foreground">
          {label}
        </Text>
        <Text numberOfLines={1} className={cn('font-sans-semibold text-sm', value ? 'text-foreground' : 'text-muted-foreground')}>
          {shown}
        </Text>
      </Pressable>
      <DateSheet
        visible={open}
        title={label}
        value={value}
        optional={optional}
        quick={quick}
        onClose={() => setOpen(false)}
        onPick={(next) => {
          onChange(next);
          setOpen(false);
        }}
      />
    </View>
  );
}

/** Quick picks plus a month calendar (pure JS, no native picker). */
export function DateSheet({
  visible,
  title,
  value,
  optional,
  quick = 'past',
  onClose,
  onPick,
}: {
  visible: boolean;
  title: string;
  value: string;
  optional?: boolean;
  quick?: DateQuick;
  onClose: () => void;
  onPick: (value: string) => void;
}) {
  const colors = useColors();
  const today = todayIso();
  const start = parseIso(value) ?? parseIso(today)!;
  const [shown, setShown] = useState({ year: start.year, month: start.month });
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) {
    // Re-centre on a newly chosen date.
    setLastValue(value);
    setShown({ year: start.year, month: start.month });
  }
  const quicks: { label: string; value: string }[] =
    quick === 'past'
      ? [
          { label: 'Today', value: today },
          { label: 'Yesterday', value: addDays(today, -1) },
        ]
      : [
          { label: 'In 7 days', value: addDays(today, 7) },
          { label: 'In 30 days', value: addDays(today, 30) },
          { label: 'In 60 days', value: addDays(today, 60) },
        ];
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      <View className="gap-3">
        <View className="flex-row flex-wrap gap-2">
          {quicks.map((item) => (
            <ChoiceChip key={item.label} label={item.label} selected={value === item.value} onPress={() => onPick(item.value)} />
          ))}
          {optional ? <ChoiceChip label="No date" selected={!value} onPress={() => onPick('')} /> : null}
        </View>
        <View className="flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            onPress={() => setShown(shiftMonth(shown.year, shown.month, -1))}
            className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
          >
            <ChevronLeft size={20} color={colors.foreground} />
          </Pressable>
          <Text className="font-sans-bold text-base">{monthTitle(shown.year, shown.month)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            onPress={() => setShown(shiftMonth(shown.year, shown.month, 1))}
            className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
          >
            <ChevronRight size={20} color={colors.foreground} />
          </Pressable>
        </View>
        <View className="gap-1">
          <View className="flex-row">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
              <Text key={index} className="flex-1 text-center text-xs text-muted-foreground">
                {day}
              </Text>
            ))}
          </View>
          {monthGrid(shown.year, shown.month).map((week, row) => (
            <View key={row} className="flex-row">
              {week.map((cell, column) =>
                cell ? (
                  <Pressable
                    key={cell}
                    accessibilityRole="button"
                    accessibilityLabel={displayDate(cell)}
                    accessibilityState={{ selected: cell === value }}
                    onPress={() => onPick(cell)}
                    className="h-11 flex-1 items-center justify-center"
                  >
                    <View
                      className={cn(
                        'h-10 w-10 items-center justify-center rounded-full',
                        cell === value ? 'bg-primary' : cell === today ? 'border border-primary' : undefined
                      )}
                    >
                      <Text
                        className={cn('text-sm', cell === value ? 'font-sans-bold text-primary-foreground' : 'text-foreground')}
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {String(Number(cell.slice(8)))}
                      </Text>
                    </View>
                  </Pressable>
                ) : (
                  <View key={`blank-${column}`} className="h-11 flex-1" />
                )
              )}
            </View>
          ))}
        </View>
        <View className="flex-row">
          <PrimaryButton label="Cancel" variant="outline" onPress={onClose} />
        </View>
      </View>
    </BottomSheet>
  );
}
