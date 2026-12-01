import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { Skeleton } from '../components/ui/misc';
import { cn } from '../lib/utils';
import { StatusPill } from './StatusPill';
import { heroFontSize, shares, toneClasses, type KitTone } from './tone';

/**
 * The one big figure on a profile or Home: label, amount (shrinks to fit),
 * then optional breakdown bar and up to 3 chips underneath.
 */
export function MoneyHero({
  label,
  value,
  error,
  tone,
  trailing,
  children,
  onPress,
  testID,
}: {
  label: string;
  /** Formatted amount; `undefined` while loading. */
  value: string | undefined;
  /** Short error shown instead of the figure. */
  error?: string;
  tone?: KitTone;
  /** Top-right control (hide amounts eye). */
  trailing?: ReactNode;
  children?: ReactNode;
  onPress?: () => void;
  testID?: string;
}) {
  const { width } = useWindowDimensions();
  const size = error ? 18 : heroFontSize(value ?? '', 36, width);
  const figure =
    value === undefined && !error ? (
      <Skeleton className="bg-slate-200 h-10 w-48 rounded-lg" />
    ) : (
      <Text
        testID={testID ? `${testID}-value` : undefined}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        className={cn('font-sans-extrabold', error ? 'text-muted-foreground' : tone ? toneClasses[tone].text : 'text-foreground')}
        style={{ fontSize: size, lineHeight: Math.round(size * 1.25), fontVariant: ['tabular-nums'], letterSpacing: -0.5 }}
      >
        {error ?? value}
      </Text>
    );
  const body = (
    <>
      <View className={cn('flex-row items-center justify-between gap-2', onPress && trailing && 'min-h-8 pr-12')}>
        <Text className="font-sans-semibold text-sm text-muted-foreground">{label}</Text>
        {onPress ? null : trailing}
      </View>
      {figure}
      {children ? <View className="gap-3 pt-1">{children}</View> : null}
    </>
  );
  const className = 'gap-1.5 rounded-3xl border border-border bg-card p-4';
  const card = onPress ? (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}: ${error ?? value ?? 'loading'}`} onPress={onPress} className={cn(className, 'active:opacity-90')}>
      {body}
    </Pressable>
  ) : (
    <View testID={testID} className={className}>
      {body}
    </View>
  );
  // A trailing control must be a sibling of the card button on web, and
  // must remain independently reachable by assistive technology on native.
  return onPress && trailing ? (
    <View className="relative">
      {card}
      <View className="absolute right-4 top-4">{trailing}</View>
    </View>
  ) : card;
}

export type BreakdownPart = { key: string; label: string; value: string | number; tone: KitTone; display?: string };

/**
 * One bar split into 2–4 parts, with a legend. Widths are shares of the PC's
 * own figures; the bar never adds anything up for display.
 */
export function BreakdownBar({ parts, hidden = false }: { parts: BreakdownPart[]; hidden?: boolean }) {
  const ratios = shares(parts.map((part) => part.value));
  const empty = ratios.every((ratio) => ratio === 0);
  return (
    <View className="gap-2">
      <View accessible={false} className="h-2.5 flex-row overflow-hidden rounded-full bg-muted">
        {empty
          ? null
          : parts.map((part, index) =>
              ratios[index]! > 0 ? (
                <View
                  key={part.key}
                  className={cn(toneClasses[part.tone].bar, index > 0 && 'ml-0.5')}
                  style={{ flexGrow: ratios[index]!, flexBasis: 0, minWidth: 4 }}
                />
              ) : null
            )}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1">
        {/* Zero parts add nothing to read ("Plans $0.00"); keep them out of the legend. */}
        {parts.filter((_, index) => empty || ratios[index]! > 0).map((part) => (
          <View key={part.key} className="flex-row items-center gap-1.5">
            <View className={cn('h-2 w-2 rounded-full', toneClasses[part.tone].bar)} />
            <Text className="text-xs text-muted-foreground">{part.label}</Text>
            {part.display !== undefined ? (
              <Text className="font-sans-semibold text-xs" style={{ fontVariant: ['tabular-nums'] }}>
                {hidden ? '••••' : part.display}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

/** Up to 3 fact chips under a hero: "Late $400", "Next 30 Nov $150". */
export function HeroChips({ chips }: { chips: { label: string; tone?: KitTone }[] }) {
  if (!chips.length) return null;
  return (
    <View className="flex-row flex-wrap gap-2">
      {chips.slice(0, 3).map((chip) => (
        <StatusPill key={chip.label} label={chip.label} tone={chip.tone ?? 'neutral'} className="px-2.5 py-1" />
      ))}
    </View>
  );
}
