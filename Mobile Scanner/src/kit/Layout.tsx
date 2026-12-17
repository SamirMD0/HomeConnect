import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Package, type LucideIcon } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { shares, toneClasses, type KitTone } from './tone';

/** Round icon button for a screen header (PDF, Share, Print). */
export function HeaderIcon({
  label,
  icon: Icon,
  onPress,
  busy,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: Boolean(busy), disabled: Boolean(disabled) }}
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={4}
      className={cn('ml-1 h-10 w-10 items-center justify-center rounded-full bg-muted active:bg-slate-200', (disabled || busy) && 'opacity-50')}
    >
      {busy ? <ActivityIndicator size="small" color={colors.foreground} /> : <Icon size={19} color={colors.foreground} />}
    </Pressable>
  );
}

/** Bottom bar for a screen's one primary action; sits under the scroll area. */
export function DockedBar({ children }: { children: ReactNode }) {
  return <View className="flex-row items-center gap-3 border-t border-border bg-card px-4 py-3">{children}</View>;
}

/** The big pill button used in docked bars and sheets. */
export function PrimaryButton({
  label,
  icon: Icon,
  onPress,
  loading,
  disabled,
  tone = 'brand',
  variant = 'solid',
  size = 'regular',
  testID,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  tone?: 'brand' | 'success' | 'danger';
  variant?: 'solid' | 'outline';
  /**
   * compact: for buttons inside a screen's content (action grids, pickers). A fixed
   * 48 dp height at any font size; the label shrinks to one line instead of wrapping
   * (a wrapped label grew the pill to about 105 dp at large font).
   */
  size?: 'regular' | 'compact';
  testID?: string;
}) {
  const colors = useColors();
  const solid = variant === 'solid';
  const compact = size === 'compact';
  const fill = tone === 'success' ? 'bg-emerald-600 active:bg-emerald-700' : tone === 'danger' ? 'bg-red-600 active:bg-red-700' : 'bg-primary active:bg-brand-700';
  const fg = solid ? colors['primary-foreground'] : colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      className={cn(
        compact
          ? 'h-12 max-h-12 min-h-12 flex-row items-center justify-center gap-1.5 rounded-2xl px-3'
          : 'h-14 min-h-14 flex-1 flex-row items-center justify-center gap-2 rounded-full px-5',
        solid ? fill : 'border border-border bg-card active:bg-muted',
        (disabled || loading) && 'opacity-50'
      )}
    >
      {loading ? <ActivityIndicator color={fg} /> : Icon ? <Icon size={compact ? 18 : 20} color={fg} /> : null}
      <Text
        className={cn('font-sans-bold', compact ? 'shrink text-sm' : 'text-base', solid ? 'text-primary-foreground' : 'text-foreground')}
        {...(compact ? { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.7, maxFontSizeMultiplier: 1.3 } : {})}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export type Segment = { key: string; label: string; count: number; tone: KitTone };

/**
 * A bar of buckets (aging, standings) where each part is tappable and
 * filters the list below. Widths are shares of the PC's own counts.
 */
export function SegmentBar({
  segments,
  active,
  onSelect,
}: {
  segments: Segment[];
  active?: string;
  onSelect: (key: string | undefined) => void;
}) {
  const ratios = shares(segments.map((segment) => segment.count));
  return (
    <View className="gap-2.5">
      <View accessible={false} className="h-3 flex-row overflow-hidden rounded-full bg-muted">
        {segments.map((segment, index) =>
          ratios[index]! > 0 ? (
            <View
              key={segment.key}
              className={cn(toneClasses[segment.tone].bar, index > 0 && 'ml-0.5', active && active !== segment.key && 'opacity-30')}
              style={{ flexGrow: ratios[index]!, flexBasis: 0, minWidth: 6 }}
            />
          ) : null
        )}
      </View>
      <View className="flex-row gap-2">
        {segments.map((segment) => {
          const selected = active === segment.key;
          return (
            <Pressable
              key={segment.key}
              testID={`segment-${segment.key}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${segment.label}: ${segment.count}`}
              onPress={() => onSelect(selected ? undefined : segment.key)}
              className={cn('min-h-14 flex-1 justify-center gap-0.5 rounded-xl border px-2 py-1.5', selected ? 'border-foreground bg-muted' : 'border-border bg-card', 'active:opacity-80')}
            >
              <View className="flex-row items-center gap-1.5">
                <View className={cn('h-2 w-2 rounded-full', toneClasses[segment.tone].bar)} />
                <Text className="font-sans-bold text-base" style={{ fontVariant: ['tabular-nums'] }}>
                  {segment.count}
                </Text>
              </View>
              <Text numberOfLines={1} className="text-[11px] text-muted-foreground">
                {segment.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Compact label/value rows (profile Info, order facts). Hides empty values. */
export function InfoRows({ rows }: { rows: [string, string | null | undefined][] }) {
  const visible = rows.filter((row): row is [string, string] => Boolean(row[1]));
  if (!visible.length) return null;
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {visible.map(([label, value], index) => (
        <View key={label} className={cn('min-h-12 flex-row gap-3 px-4 py-3', index > 0 && 'border-t border-border')}>
          <Text className="w-28 text-sm text-muted-foreground">{label}</Text>
          <Text className="flex-1 text-right text-sm" style={{ writingDirection: 'auto', fontVariant: ['tabular-nums'] }}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** A sold line: product tile, name, "2 × $150.00", line total on the right. */
export function ProductLine({ name, detail, total, image }: { name: string; detail: string; total: string; image?: ReactNode }) {
  const colors = useColors();
  return (
    <View className="min-h-16 flex-row items-center gap-3 bg-card px-4 py-2.5">
      {image ?? (
        <View className="h-12 w-12 items-center justify-center rounded-xl bg-muted">
          <Package size={20} color={colors['slate-500']} />
        </View>
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {name}
        </Text>
        <Text numberOfLines={1} className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
          {detail}
        </Text>
      </View>
      <Text className="font-sans-bold text-[15px]" style={{ fontVariant: ['tabular-nums'] }}>
        {total}
      </Text>
    </View>
  );
}

/** Receipt "paper": a white sheet on the page with a dashed tear line. */
export function Paper({ children }: { children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-white px-5 py-5 shadow-sm">
      {children}
    </View>
  );
}
export function PaperRule() {
  return <View className="my-3 border-t border-dashed border-slate-300" />;
}
export function PaperLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className="flex-row items-start justify-between gap-3 py-1">
      <Text className={cn('flex-1 text-sm text-slate-600', strong && 'font-sans-semibold text-slate-900')} style={{ writingDirection: 'auto', textAlign: 'left' }}>
        {label}
      </Text>
      <Text className={cn('text-sm text-slate-900', strong && 'font-sans-bold text-base')} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
}

/** A labelled block for forms: one question per block. */
export function FormBlock({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <View className="gap-3 rounded-2xl border border-border bg-card p-4">
      <View className="gap-0.5">
        <Text accessibilityRole="header" className="font-sans-bold text-base">
          {title}
        </Text>
        {hint ? <Text className="text-[13px] text-muted-foreground">{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}
