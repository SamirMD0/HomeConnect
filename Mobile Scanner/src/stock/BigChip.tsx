import type { LucideIcon } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';

/** A 56 dp choice chip for the scanner flows (gloved hands, one thumb). */
export function BigChip({
  label,
  selected = false,
  icon: Icon,
  onPress,
  testID,
}: {
  label: string;
  selected?: boolean;
  icon?: LucideIcon;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      className={cn(
        'min-h-14 flex-row items-center justify-center gap-2 rounded-2xl border px-4',
        selected ? 'border-primary bg-primary' : 'border-border bg-card active:bg-muted'
      )}
    >
      {Icon ? <Icon size={18} color={selected ? colors['primary-foreground'] : colors.foreground} /> : null}
      <Text className={cn('font-sans-semibold text-sm', selected ? 'text-primary-foreground' : 'text-foreground')}>{label}</Text>
    </Pressable>
  );
}
