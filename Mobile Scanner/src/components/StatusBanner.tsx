import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { Text } from './ui/text';

const tones = {
  info: { box: 'bg-brand-50', text: 'text-brand-800', icon: 'brand-700', name: 'information-circle' },
  success: { box: 'bg-emerald-50', text: 'text-emerald-800', icon: 'emerald-700', name: 'checkmark-circle' },
  warning: { box: 'bg-amber-50', text: 'text-amber-800', icon: 'amber-700', name: 'warning' },
  danger: { box: 'bg-red-50', text: 'text-red-800', icon: 'red-700', name: 'alert-circle' },
} as const;

interface StatusBannerProps {
  message: string;
  tone?: keyof typeof tones;
}

/** A compact tinted note: icon + one line of words. */
export function StatusBanner({ message, tone = 'info' }: StatusBannerProps) {
  const colors = useColors();
  const look = tones[tone];
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      className={cn('flex-row items-start gap-2.5 rounded-xl px-3.5 py-3', look.box)}
    >
      <Ionicons name={look.name} size={18} color={colors[look.icon]} accessible={false} />
      <Text className={cn('flex-1 font-sans-medium text-sm', look.text)}>{message}</Text>
    </View>
  );
}
