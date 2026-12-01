import { View } from 'react-native';
import { cn } from '../lib/utils';
import { toneClasses, type KitTone } from '../kit/tone';

/** A plain bar (0..1) for deposit paid against the item price. Display only. */
export function ProgressBar({ progress, tone = 'brand' }: { progress: number; tone?: KitTone }) {
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return (
    <View accessible={false} className="h-2.5 overflow-hidden rounded-full bg-muted">
      <View className={cn('h-full rounded-full', toneClasses[tone].bar)} style={{ width: `${percent}%` }} />
    </View>
  );
}
