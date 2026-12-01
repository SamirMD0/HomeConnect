import { View } from 'react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { StatusPill } from './StatusPill';
import { toneClasses, type KitTone } from './tone';

/** 0..1 from a done/total pair, clamped. Counts or PC amounts; display only. */
export function progressOf(done: string | number, total: string | number) {
  const a = Number(String(done).replace(/,/g, '')),
    b = Number(String(total).replace(/,/g, ''));
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= 0) return 0;
  return Math.max(0, Math.min(1, a / b));
}

/**
 * A plan, deposit or count as one row with a progress bar:
 * "4 of 12 paid · next 30 Nov $150" with a status pill.
 */
export function ProgressRow({
  title,
  meta,
  progress,
  amount,
  pill,
  tone = 'brand',
  onPress,
  testID,
}: {
  title: string;
  meta?: string;
  /** 0..1 */
  progress: number;
  amount?: string;
  pill?: { label: string; tone: KitTone };
  tone?: KitTone;
  onPress?: () => void;
  testID?: string;
}) {
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : 'summary'}
      accessibilityLabel={[title, meta, amount, `${percent}%`, pill?.label].filter(Boolean).join(', ')}
      className={cn('gap-2 bg-card px-4 py-3', onPress && 'active:bg-muted')}
    >
      <View className="flex-row items-center gap-2">
        <Text numberOfLines={1} className="min-w-0 flex-1 font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {title}
        </Text>
        {amount ? (
          <Text className="font-sans-bold text-[15px]" style={{ fontVariant: ['tabular-nums'] }}>
            {amount}
          </Text>
        ) : null}
      </View>
      <View accessible={false} className="h-2 overflow-hidden rounded-full bg-muted">
        <View className={cn('h-full rounded-full', toneClasses[tone].bar)} style={{ width: `${percent}%` }} />
      </View>
      <View className="flex-row items-center gap-2">
        {meta ? (
          <Text numberOfLines={1} className="min-w-0 flex-1 text-[13px] text-muted-foreground">
            {meta}
          </Text>
        ) : (
          <View className="flex-1" />
        )}
        {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
      </View>
    </Pressable>
  );
}
