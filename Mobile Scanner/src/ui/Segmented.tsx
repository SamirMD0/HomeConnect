import { Pressable, View } from 'react-native';
import { cn } from '../lib/utils';
import { Text } from '../components/ui/text';

/**
 * Segmented pills (Today · Week · Month): a soft track, the selected pill is
 * a raised surface. 2–4 options; more belong in a picker.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Read by screen readers before the options. */
  label: string;
}) {
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} className="flex-row gap-1 rounded-full bg-muted p-1">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            className={cn(
              'h-10 flex-1 items-center justify-center rounded-full px-3',
              selected ? 'bg-card shadow-sm shadow-black/10' : 'active:bg-slate-200'
            )}
          >
            <Text
              numberOfLines={1}
              className={cn('text-sm', selected ? 'font-sans-semibold text-foreground' : 'font-sans-medium text-muted-foreground')}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
