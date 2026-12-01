import { View } from 'react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';

/** Sibling views on one page (Activity · Plans · Info); content swaps in place. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" className="flex-row rounded-full bg-muted p-1">
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <Pressable
            key={tab.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(tab.value)}
            // Grow from the label's own width: four tabs fit at 360 dp without cutting "Purchases".
            className={cn('h-10 shrink grow basis-auto flex-row items-center justify-center gap-1.5 rounded-full px-2', selected && 'bg-card shadow-sm')}
          >
            <Text numberOfLines={1} className={cn('font-sans-semibold text-sm', selected ? 'text-foreground' : 'text-muted-foreground')}>
              {tab.label}
            </Text>
            {tab.count !== undefined ? (
              <Text className="font-sans-semibold text-xs text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                {tab.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
