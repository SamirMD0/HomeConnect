import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { useColors } from '../theme/ThemeProvider';

/** A titled block that opens in place; closed by default (Price breakdown, Info). */
export function Collapsible({ title, defaultOpen = false, children, testID }: { title: string; defaultOpen?: boolean; children: ReactNode; testID?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const colors = useColors();
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="min-h-12 flex-row items-center justify-between px-4 active:bg-muted"
      >
        <Text className="font-sans-semibold text-[15px]">{title}</Text>
        {open ? <ChevronUp size={18} color={colors['slate-500']} /> : <ChevronDown size={18} color={colors['slate-500']} />}
      </Pressable>
      {open ? <View className="border-t border-border">{children}</View> : null}
    </View>
  );
}

/** Label/value rows without their own card, for use inside a Collapsible. */
export function PlainRows({ rows }: { rows: [string, string | null | undefined][] }) {
  return (
    <View>
      {rows
        .filter((row): row is [string, string] => Boolean(row[1]))
        .map(([label, value], index) => (
          <View key={label} className={index > 0 ? 'min-h-11 flex-row gap-3 border-t border-border px-4 py-2.5' : 'min-h-11 flex-row gap-3 px-4 py-2.5'}>
            <Text className="w-32 text-sm text-muted-foreground">{label}</Text>
            <Text className="flex-1 text-right text-sm" style={{ writingDirection: 'auto', fontVariant: ['tabular-nums'] }}>
              {value}
            </Text>
          </View>
        ))}
    </View>
  );
}
