import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { toneClasses, type KitTone } from './tone';

/** Small tinted status label. Colour always comes with words. */
export function StatusPill({ label, tone = 'neutral', className }: { label: string; tone?: KitTone; className?: string }) {
  const classes = toneClasses[tone];
  return (
    <View className={cn('min-h-[22px] max-w-full items-center justify-center self-start rounded-full px-2 py-0.5', classes.soft, className)}>
      <Text numberOfLines={1} className={cn('font-sans-semibold text-[11px]', classes.text)}>
        {label}
      </Text>
    </View>
  );
}
