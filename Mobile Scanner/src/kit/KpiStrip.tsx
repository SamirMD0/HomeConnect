import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { Skeleton } from '../components/ui/misc';
import { cn } from '../lib/utils';
import { toneClasses, type KitTone } from './tone';

export type Kpi = {
  key: string;
  label: string;
  /** Already formatted by the PC/shared formatter. `undefined` = loading. */
  value: string | undefined;
  tone?: KitTone;
  /** Tapping applies this tile's filter. */
  onPress?: () => void;
  active?: boolean;
};

/**
 * 2–4 small figures on top of a hub; each tile is a filter. Tiles share the
 * row from 360 dp up and scroll sideways below that (or at large font).
 */
export function KpiStrip({ items, testID, columns }: { items: Kpi[]; testID?: string; columns?: number }) {
  const { width, fontScale } = useWindowDimensions();
  // Text room inside a shared-row tile: screen minus page padding and gaps, minus tile padding.
  const slots = Math.max(items.length, columns ?? 0);
  const shared = (width - 32 - 10 * (slots - 1)) / slots - 24;
  const tooLong = items.some((item) => item.value !== undefined && emsOf(item.value) * 12 > shared);
  const scroll = width < 360 || tooLong || (fontScale > 1.2 && items.length > 2 && width < 412);
  // Scrolling tiles grow with their figure, so they keep the full size.
  const room = scroll ? 1000 : shared;
  const tiles = items.map((item) => <Tile key={item.key} item={item} fixed={scroll} room={room} />);
  if (scroll)
    return (
      <ScrollView
        testID={testID}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2.5 pr-4"
      >
        {tiles}
      </ScrollView>
    );
  return (
    <View testID={testID} className="flex-row gap-2.5">
      {tiles}
      {/* Keep tile widths equal when a row has fewer items than columns. */}
      {Array.from({ length: Math.max(0, (columns ?? 0) - items.length) }, (_, index) => (
        <View key={`spacer-${index}`} className="flex-1" />
      ))}
    </View>
  );
}


/**
 * Font size that fits `value` on one line in `room` px (bold digits are about
 * 0.6 em wide). Between 11 and 18; the web build ignores adjustsFontSizeToFit.
 */
export function kpiFontSize(value: string, room = 90) {
  return Math.max(11, Math.min(18, Math.floor(room / Math.max(emsOf(value), 1))));
}
const emsOf = (value: string) =>
  Array.from(value).reduce((sum, char) => sum + (/[.,:'\s]/.test(char) ? 0.32 : 0.7), 0);

function Tile({ item, fixed, room }: { item: Kpi; fixed: boolean; room: number }) {
  const size = item.value === undefined ? 18 : kpiFontSize(item.value, room);
  const tone = toneClasses[item.tone ?? 'neutral'];
  const strong = item.tone && item.tone !== 'neutral' ? tone.text : 'text-foreground';
  return (
    <Pressable
      testID={`kpi-${item.key}`}
      accessibilityRole={item.onPress ? 'button' : 'summary'}
      accessibilityState={item.onPress ? { selected: Boolean(item.active) } : undefined}
      accessibilityLabel={`${item.label}: ${item.value ?? 'loading'}`}
      disabled={!item.onPress}
      onPress={item.onPress}
      className={cn(
        'min-h-[68px] justify-between gap-1 rounded-2xl border bg-card px-3 py-2.5',
        fixed ? 'min-w-[120px] max-w-[220px]' : 'flex-1 basis-0',
        item.active ? 'border-primary bg-brand-50' : 'border-border',
        item.onPress && 'active:opacity-80'
      )}
    >
      {item.value === undefined ? (
        <Skeleton className="bg-slate-200 h-6 w-16 rounded-md" />
      ) : (
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} className={cn('font-sans-bold', strong)} style={{ fontVariant: ['tabular-nums'], fontSize: size, lineHeight: Math.round(size * 1.3) }}>
          {item.value}
        </Text>
      )}
      <Text numberOfLines={2} className="text-xs leading-4 text-muted-foreground">
        {item.label}
      </Text>
    </Pressable>
  );
}
