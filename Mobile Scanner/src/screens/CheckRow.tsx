import { View } from 'react-native';
import { Check } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';

/** A 48 dp checkbox row (receive stock, duplicate confirmation, VAT). */
export function CheckRow({ checked, label, hint, onPress }: { checked: boolean; label: string; hint?: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onPress}
      className="min-h-12 flex-row items-center gap-3 rounded-xl px-1 active:bg-muted"
    >
      <View className={checked ? 'h-6 w-6 items-center justify-center rounded-md bg-primary' : 'h-6 w-6 rounded-md border-2 border-slate-300'}>
        {checked ? <Check size={16} color={colors['primary-foreground']} /> : null}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-sans-semibold text-sm">{label}</Text>
        {hint ? <Text className="text-xs text-muted-foreground">{hint}</Text> : null}
      </View>
    </Pressable>
  );
}
