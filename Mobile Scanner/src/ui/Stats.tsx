import { cloudMode } from '../offline/cloud-mode';
import { CLOUD_WRITE_NOTE } from '../offline/cloud-policy';
import type { ReactNode } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import { cn } from '../lib/utils';
import { Text } from '../components/ui/text';
import { Caption } from '../components/ui/card';
import { useColors } from '../theme/ThemeProvider';
import { useToneColors, type Tone } from './Badge';

/**
 * Hero card: the one number a screen is about (Total owed, Today's sales).
 * Big figure on a raised surface, chips under it. One per screen.
 */
export function HeroCard({
  label,
  value,
  caption,
  trend,
  onPress,
  accessibilityLabel,
  children,
}: {
  label: string;
  value: string;
  caption?: string;
  trend?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Optional row under the figure (e.g. three small figures). */
  children?: ReactNode;
}) {
  const colors = useColors();
  const body = (
    <>
      <View className="flex-row items-start gap-3">
        <View className="flex-1 gap-1">
          <Caption>{label}</Caption>
          <Text className="font-sans-extrabold text-[34px] leading-[40px]" numberOfLines={1} adjustsFontSizeToFit>
            {value}
          </Text>
        </View>
        {onPress ? (
          <View className="h-9 w-9 items-center justify-center rounded-full bg-muted">
            <Ionicons name="chevron-forward" size={18} color={colors.foreground} accessible={false} />
          </View>
        ) : null}
      </View>
      {trend || caption ? (
        <View className="flex-row flex-wrap items-center gap-2">
          {trend}
          {caption ? <Text className="text-sm text-muted-foreground">{caption}</Text> : null}
        </View>
      ) : null}
      {children}
    </>
  );
  const box = 'gap-3 rounded-3xl border border-border bg-card p-5';
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? `${label}, ${value}${caption ? `. ${caption}` : ''}`}
      onPress={onPress}
      className={cn(box, 'active:opacity-90')}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={accessibilityLabel ?? `${label}, ${value}`} className={box}>
      {body}
    </View>
  );
}

/** Small figure inside a group (hero card or a stat strip): icon, caption, value. */
export function MiniStat({
  icon,
  tone = 'brand',
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  label: string;
  value: string;
}) {
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} className="flex-1 items-center gap-1.5">
      <IconTile icon={icon} tone={tone} size={32} />
      <Caption className="text-[10px]" numberOfLines={1}>
        {label}
      </Caption>
      <Text className="font-sans-bold text-sm" numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/** Rounded square with a tinted ground and a line icon. */
export function IconTile({
  icon,
  tone = 'brand',
  size = 44,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  size?: number;
}) {
  const colors = useToneColors()[tone];
  return (
    <View
      className="items-center justify-center"
      style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: colors.bg }}
    >
      <Ionicons name={icon} size={Math.round(size * 0.5)} color={colors.fg} accessible={false} />
    </View>
  );
}

/**
 * One figure in a list: tile, title, small detail, amount on the right with
 * an optional chip under it.
 */
export function StatRow({
  icon,
  tone = 'brand',
  title,
  detail,
  value,
  chip,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  title: string;
  detail?: string;
  value: string;
  chip?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${title}${detail ? `, ${detail}` : ''}, ${value}`}
      disabled={!onPress}
      onPress={onPress}
      className="min-h-[60px] flex-row items-center gap-3 rounded-2xl px-3 py-2.5 active:bg-muted"
    >
      <IconTile icon={icon} tone={tone} size={40} />
      <View className="flex-1 gap-0.5">
        <Text className="font-sans-semibold text-[15px]" numberOfLines={1}>
          {title}
        </Text>
        {detail ? <Text className="text-xs text-muted-foreground">{detail}</Text> : null}
      </View>
      <View className="items-end gap-1">
        <Text className="font-sans-bold text-[15px]">{value}</Text>
        {chip}
      </View>
    </Pressable>
  );
}

export interface QuickAction {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  tone?: Tone;
  /** Count shown on the tile, e.g. pending bills. */
  badge?: number;
  cloudWrite?: boolean;
}

/** Round icon buttons with one-word labels, four per row. */
export function QuickGrid({ actions, columns = 4 }: { actions: QuickAction[]; columns?: number }) {
  const colors = useColors();
  const tones = useToneColors();
  return (
    <View className="flex-row flex-wrap" style={{ rowGap: 14 }}>
      {actions.map((action) => {
        const blocked = cloudMode() && Boolean(action.cloudWrite);
        const tone = tones[action.tone ?? 'neutral'];
        return (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={`${action.label}${action.badge ? `, ${action.badge} waiting` : ''}`}
            onPress={action.onPress}
            disabled={blocked}
            accessibilityState={{ disabled: blocked }}
            accessibilityHint={blocked ? CLOUD_WRITE_NOTE : undefined}
            className={cn('items-center gap-1.5', blocked && 'opacity-40')}
            style={{ width: `${100 / columns}%` }}
          >
            {({ pressed }) => (
              <>
                <View
                  className="h-14 w-14 items-center justify-center rounded-full"
                  style={{ backgroundColor: pressed ? colors['slate-200'] : action.tone ? tone.bg : colors.card, borderWidth: 1, borderColor: colors.border }}
                >
                  <Ionicons name={action.icon} size={22} color={action.tone ? tone.fg : colors.foreground} accessible={false} />
                  {action.badge ? (
                    <View
                      className="absolute -right-1 -top-1 h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1"
                      style={{ borderWidth: 2, borderColor: colors.background }}
                    >
                      <Text className="font-sans-bold text-[10px] text-white">{action.badge > 99 ? '99+' : action.badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text className="text-center font-sans-medium text-xs" numberOfLines={1}>
                  {action.label}
                </Text>
              </>
            )}
          </Pressable>
        );
      })}
      {cloudMode() && actions.some((action) => action.cloudWrite) ? (
        <Text className="w-full text-xs text-muted-foreground">{CLOUD_WRITE_NOTE}</Text>
      ) : null}
    </View>
  );
}


/**
 * A figure tile for a two-column grid: tinted icon, value, label. Tap opens
 * the detail when `onPress` is set.
 */
export function StatTile({
  icon,
  tone = 'brand',
  label,
  value,
  detail,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  label: string;
  value: string;
  detail?: string;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}${detail ? `, ${detail}` : ''}, ${value}`}
      disabled={!onPress}
      onPress={onPress}
      className="flex-1 gap-2.5 rounded-2xl border border-border bg-card p-3.5 active:bg-muted"
    >
      <IconTile icon={icon} tone={tone} size={34} />
      <View className="gap-0.5">
        <Text className="font-sans-bold text-lg" numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {label}
          {detail ? ` · ${detail}` : ''}
        </Text>
      </View>
    </Pressable>
  );
}
