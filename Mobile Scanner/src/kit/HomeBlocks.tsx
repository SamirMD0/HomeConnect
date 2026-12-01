import type { ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { ChevronRight, RotateCw, type LucideIcon } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { Skeleton } from '../components/ui/misc';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { toneClasses, toneColorKey, type KitTone } from './tone';
import { kpiFontSize } from './KpiStrip';

/** Section title with an optional right-side link ("All"). */
export function SectionHeader({ title, action }: { title: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View className="mt-1 flex-row items-center justify-between">
      <Text accessibilityRole="header" className="font-sans-bold text-base">
        {title}
      </Text>
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} className="h-9 justify-center px-1">
          <Text className="font-sans-semibold text-sm text-primary">{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export type Launcher = { key: string; label: string; icon: LucideIcon; onPress: () => void; badge?: number };

/**
 * Launcher grid (Shopify POS smart grid): every tile only opens a screen.
 * 4 per row, 3 below 360 dp or at large font, 5 from 600 dp.
 */
export function LauncherGrid({ items }: { items: Launcher[] }) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const columns = width >= 600 ? 5 : width < 360 || fontScale > 1.2 ? 3 : 4;
  const basis = `${100 / columns}%` as const;
  return (
    <View className="-mx-1 flex-row flex-wrap">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <View key={item.key} style={{ width: basis }} className="p-1">
            <Pressable
              testID={`launch-${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={item.badge ? `${item.label}, ${item.badge} waiting` : item.label}
              onPress={item.onPress}
              className="min-h-[84px] items-center justify-center gap-2 rounded-2xl border border-border bg-card px-1 py-3 active:bg-muted"
            >
              <View>
                <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-50">
                  <Icon size={22} color={colors['brand-600']} />
                </View>
                {item.badge ? (
                  <View className="absolute -right-2 -top-1.5 min-w-5 items-center rounded-full border-2 border-card bg-amber-500 px-1">
                    <Text className="font-sans-bold text-[10px] text-white">{item.badge > 99 ? '99+' : item.badge}</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={2} className="text-center font-sans-semibold text-xs leading-4">
                {item.label}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

export type Attention = {
  key: string;
  icon: LucideIcon;
  tone: KitTone;
  title: string;
  /** Second line, ≤ 6 words. */
  meta?: string;
  /** Count or amount on the right. */
  value?: string;
  onPress: () => void;
  state?: 'loading' | 'error';
  onRetry?: () => void;
};

/** "Needs attention" feed: one row per issue, each opens its filtered list. */
export function AttentionFeed({ items, allClear = 'All clear' }: { items: Attention[]; allClear?: string }) {
  const colors = useColors();
  if (!items.length)
    return (
      <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-4">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-emerald-50">
          <Text className="font-sans-bold text-emerald-700">✓</Text>
        </View>
        <Text className="font-sans-semibold text-sm">{allClear}</Text>
      </View>
    );
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {items.map((item, index) => {
        const Icon = item.icon;
        const tone = toneClasses[item.tone];
        return (
          <Pressable
            key={item.key}
            testID={`attention-${item.key}`}
            accessibilityRole="button"
            accessibilityLabel={[item.title, item.meta, item.value].filter(Boolean).join(', ')}
            onPress={item.state === 'error' && item.onRetry ? item.onRetry : item.onPress}
            className={cn('min-h-[60px] flex-row items-center gap-3 px-4 py-2.5 active:bg-muted', index > 0 && 'border-t border-border')}
          >
            <View className={cn('h-10 w-10 items-center justify-center rounded-full', tone.soft)}>
              <Icon size={19} color={colors[toneColorKey[item.tone]]} />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text numberOfLines={1} className="font-sans-semibold text-[15px]">
                {item.title}
              </Text>
              {item.state === 'loading' ? (
                <Skeleton className="bg-slate-200 h-3 w-24 rounded-md" />
              ) : item.meta || item.state === 'error' ? (
                <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
                  {item.state === 'error' ? 'Not loaded · tap to retry' : item.meta}
                </Text>
              ) : null}
            </View>
            {item.state === 'error' ? (
              <RotateCw size={17} color={colors['slate-500']} />
            ) : item.value ? (
              <Text
                numberOfLines={1}
                className={cn('font-sans-bold', tone.text)}
                style={{ fontVariant: ['tabular-nums'], fontSize: Math.min(15, kpiFontSize(item.value, 100)) }}
              >
                {item.value}
              </Text>
            ) : null}
            <ChevronRight size={18} color={colors['slate-400']} />
          </Pressable>
        );
      })}
    </View>
  );
}

export type ReportTile = { key: string; title: string; icon: LucideIcon; figure?: string; onPress: () => void };

/** Pinned reports as a sideways row of tiles. */
export function ReportStrip({ items }: { items: ReportTile[] }) {
  const colors = useColors();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2.5 pr-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Pressable
            key={item.key}
            testID={`report-${item.key}`}
            accessibilityRole="button"
            accessibilityLabel={item.figure ? `${item.title}, ${item.figure}` : item.title}
            onPress={item.onPress}
            className="w-[140px] justify-between gap-3 rounded-2xl border border-border bg-card p-3 active:bg-muted"
          >
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-muted">
              <Icon size={18} color={colors.foreground} />
            </View>
            <View className="gap-0.5">
              {item.figure ? (
                <Text numberOfLines={1} className="font-sans-bold" style={{ fontVariant: ['tabular-nums'], fontSize: Math.min(16, kpiFontSize(item.figure, 114)) }}>
                  {item.figure}
                </Text>
              ) : null}
              <Text numberOfLines={2} className="font-sans-semibold text-[13px] leading-4">
                {item.title}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A short inline error with Retry, for a block that failed to load. */
export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const colors = useColors();
  return (
    <View className="flex-row items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
      <Text className="flex-1 text-sm text-red-700">{message}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={onRetry} className="h-10 w-10 items-center justify-center rounded-full active:bg-red-100">
          <RotateCw size={18} color={colors['red-700']} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Wraps a block so it can be shown in the Design preview with a caption. */
export function Specimen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text className="font-sans-semibold text-xs uppercase tracking-wider text-muted-foreground">{title}</Text>
      {children}
    </View>
  );
}
