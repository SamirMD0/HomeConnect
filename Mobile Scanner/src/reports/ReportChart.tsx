import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import type { ChartSpec } from './report-detail-model';

const SLICE_KEYS = ['brand-600', 'emerald-500', 'amber-500', 'sky-500', 'orange-500'] as const;
const AGING_KEYS = ['emerald-500', 'amber-400', 'orange-500', 'red-500', 'red-700'] as const;

/** One chart per report: day bars, share donut or aging bars. Figures are the PC's. */
export function ReportChart({ chart }: { chart: ChartSpec }) {
  return (
    <View testID={`report-chart-${chart.kind}`} className="gap-3 rounded-2xl border border-border bg-card p-4">
      <Text className="font-sans-semibold text-sm text-muted-foreground">{chart.title}</Text>
      {chart.kind === 'bars' ? <DayBars chart={chart} /> : chart.kind === 'donut' ? <Donut chart={chart} /> : <AgingBars chart={chart} />}
    </View>
  );
}

function DayBars({ chart }: { chart: Extract<ChartSpec, { kind: 'bars' }> }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [picked, setPicked] = useState<number | null>(null);
  const plot = Math.min(width, 760) - 64;
  const height = 140;
  const max = Math.max(...chart.points.map((point) => point.value), 0);
  const min = Math.min(...chart.points.map((point) => point.value), 0);
  const span = max - min || 1;
  const zero = (max / span) * height;
  const step = plot / Math.max(chart.points.length, 1);
  const bar = Math.max(2, Math.min(24, step * 0.7));
  const shown = picked !== null ? chart.points[picked] : chart.points.reduce((best, point) => (Math.abs(point.value) > Math.abs(best.value) ? point : best), chart.points[0]!);
  return (
    <View className="gap-2">
      {shown ? (
        <View className="flex-row items-baseline justify-between">
          <Text className="text-xs text-muted-foreground">{picked !== null ? shown.label : `Highest · ${shown.label}`}</Text>
          <Text className="font-sans-bold text-base" style={{ fontVariant: ['tabular-nums'] }}>
            {shown.display}
          </Text>
        </View>
      ) : null}
      <View>
        <Svg width={plot} height={height}>
          <Line x1={0} x2={plot} y1={zero} y2={zero} stroke={colors['slate-300']} strokeWidth={1} />
          {chart.points.map((point, index) => {
            const size = (Math.abs(point.value) / span) * height;
            const y = point.value >= 0 ? zero - size : zero;
            const fill = point.value < 0 ? colors['red-500'] : index === picked ? colors['brand-800'] : colors.primary;
            return <Rect key={point.key} x={index * step + (step - bar) / 2} y={y} width={bar} height={Math.max(size, point.value ? 1 : 0)} rx={Math.min(3, bar / 3)} fill={fill} />;
          })}
        </Svg>
        {/* Tap targets over the bars (SVG shapes are not reliable press targets on web). */}
        <View className="absolute inset-0 flex-row">
          {chart.points.map((point, index) => (
            <Pressable
              key={point.key}
              accessibilityRole="button"
              accessibilityLabel={`${point.label}, ${point.display}`}
              onPress={() => setPicked(index === picked ? null : index)}
              style={{ width: step, height }}
            />
          ))}
        </View>
      </View>
      <View className="flex-row justify-between">
        <Text className="text-[11px] text-muted-foreground">{chart.points[0]?.label}</Text>
        <Text className="text-[11px] text-muted-foreground">{chart.points[chart.points.length - 1]?.label}</Text>
      </View>
    </View>
  );
}

function Donut({ chart }: { chart: Extract<ChartSpec, { kind: 'donut' }> }) {
  const colors = useColors();
  const size = 132,
    stroke = 22,
    radius = (size - stroke) / 2,
    circumference = 2 * Math.PI * radius;
  const total = chart.slices.reduce((sum, slice) => sum + slice.value, 0) + chart.others;
  // Arc lengths only (display geometry); every printed amount is a row's own figure.
  let offset = 0;
  const arcs = [...chart.slices.map((slice, index) => ({ key: slice.key, value: slice.value, color: colors[SLICE_KEYS[index % SLICE_KEYS.length]!] })), ...(chart.others > 0 ? [{ key: 'others', value: chart.others, color: colors['slate-300'] }] : [])].map((arc) => {
    const length = total ? (arc.value / total) * circumference : 0;
    const drawn = { ...arc, length, offset };
    offset += length;
    return drawn;
  });
  return (
    <View className="flex-row items-center gap-4">
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.muted} strokeWidth={stroke} fill="none" />
        {arcs.map((arc) => (
          <Circle
            key={arc.key}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={arc.color}
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={`${Math.max(arc.length - 1.5, 0.5)} ${circumference}`}
            strokeDashoffset={-arc.offset}
          />
        ))}
      </Svg>
      <View className="min-w-0 flex-1 gap-1.5">
        {chart.slices.map((slice, index) => (
          <View key={slice.key} className="flex-row items-center gap-2">
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors[SLICE_KEYS[index % SLICE_KEYS.length]!] }} />
            <Text numberOfLines={1} className="min-w-0 flex-1 text-xs" style={{ writingDirection: 'auto', textAlign: 'left' }}>
              {slice.label}
            </Text>
            <Text className="font-sans-semibold text-xs" style={{ fontVariant: ['tabular-nums'] }}>
              {slice.display}
            </Text>
          </View>
        ))}
        {chart.othersCount ? (
          <View className="flex-row items-center gap-2">
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors['slate-300'] }} />
            <Text className="text-xs text-muted-foreground">{`${chart.othersCount} more in the table`}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function AgingBars({ chart }: { chart: Extract<ChartSpec, { kind: 'aging' }> }) {
  const colors = useColors();
  const max = Math.max(...chart.points.map((point) => point.value), 0) || 1;
  return (
    <View className="gap-2.5">
      {chart.points.map((point, index) => (
        <View key={point.key} className="gap-1">
          <View className="flex-row items-baseline justify-between gap-2">
            <Text className="text-xs text-muted-foreground">{`${point.label} · ${point.count}`}</Text>
            <Text className="font-sans-semibold text-xs" style={{ fontVariant: ['tabular-nums'] }}>
              {point.display}
            </Text>
          </View>
          <View className="h-3 overflow-hidden rounded-full bg-muted">
            <View
              className={cn('h-full rounded-full')}
              style={{ width: `${(point.value / max) * 100}%`, backgroundColor: colors[AGING_KEYS[Math.min(index, AGING_KEYS.length - 1)]!] }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
