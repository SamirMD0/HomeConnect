import { Children, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { Skeleton } from '../components/ui/misc';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, SHEET_CLOSE_MS } from './BottomSheet';
import { StatusPill } from './StatusPill';
import { initialOf, toneClasses, toneColorKey, type KitTone } from './tone';

/** Arabic keeps its own direction, but every name starts at the column's left edge (no zigzag). */
export const NAME_STYLE = { writingDirection: 'auto', textAlign: 'left' } as const;

export type QuickAction = {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  tone?: KitTone;
};

/**
 * The one list row: avatar, name, one status-driven meta line, amount and a
 * pill on the right. Exactly two lines, unless `stacked` gives long names the
 * full width with the figures under them. Long-press opens quick actions.
 */
export function EntityRow({
  name,
  meta,
  amount,
  amountTone,
  pill,
  ring,
  onPress,
  actions,
  testID,
  icon: LeadIcon,
  stacked = false,
}: {
  /** Shows an icon tile instead of the letter avatar (orders, documents). */
  icon?: LucideIcon;
  name: string;
  /** Why this row matters: "3 late · since 2 Oct", "Due 30 Nov". */
  meta?: string;
  /** Already formatted. */
  amount?: string;
  amountTone?: KitTone;
  pill?: { label: string; tone: KitTone };
  /** Status ring on the avatar: red late, amber due soon, none when fine. */
  ring?: KitTone;
  onPress?: () => void;
  actions?: QuickAction[];
  testID?: string;
  /** Name and meta in full across the row, amount and pill on the line below. */
  stacked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hasActions = Boolean(actions?.length);
  const figures =
    amount !== undefined || pill ? (
      <View className={stacked ? 'mt-1 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1' : 'max-w-[46%] shrink-0 items-end gap-1'}>
        {amount !== undefined ? (
          <Text
            numberOfLines={stacked ? undefined : 1}
            className={cn('font-sans-bold text-[15px]', amountTone ? toneClasses[amountTone].text : 'text-foreground')}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {amount}
          </Text>
        ) : null}
        {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
      </View>
    ) : null;
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={[name, meta, amount, pill?.label].filter(Boolean).join(', ')}
        accessibilityHint={hasActions ? 'Long press for quick actions' : undefined}
        onPress={onPress}
        onLongPress={hasActions ? () => setOpen(true) : undefined}
        delayLongPress={350}
        className="min-h-[64px] flex-row items-center gap-3 bg-card px-4 py-2.5 active:bg-muted"
      >
        {LeadIcon ? <IconTile icon={LeadIcon} ring={ring} /> : <Avatar name={name} ring={ring} />}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={stacked ? undefined : 1} className="font-sans-semibold text-[15px]" style={NAME_STYLE}>
            {name}
          </Text>
          {meta ? (
            <Text numberOfLines={stacked ? undefined : 1} className="text-[13px] text-muted-foreground">
              {meta}
            </Text>
          ) : null}
          {stacked ? figures : null}
        </View>
        {stacked ? null : figures}
      </Pressable>
      {hasActions ? (
        <QuickActionSheet visible={open} onClose={() => setOpen(false)} title={name} actions={actions!} />
      ) : null}
    </>
  );
}

export function Avatar({ name, ring, size = 42 }: { name: string; ring?: KitTone; size?: number }) {
  const ringed = ring && ring !== 'neutral';
  return (
    <View
      className={cn('items-center justify-center rounded-full border-2', ringed ? toneClasses[ring!].ring : 'border-transparent')}
      style={{ width: size + 6, height: size + 6 }}
    >
      <View className="items-center justify-center rounded-full bg-brand-50" style={{ width: size, height: size }}>
        <Text className="font-sans-bold text-brand-700" style={{ fontSize: Math.round(size * 0.36), lineHeight: Math.round(size * 0.5) }}>
          {initialOf(name)}
        </Text>
      </View>
    </View>
  );
}

function IconTile({ icon: Icon, ring }: { icon: LucideIcon; ring?: KitTone }) {
  const colors = useColors();
  const ringed = ring && ring !== 'neutral';
  return (
    <View className={cn('h-12 w-12 items-center justify-center rounded-2xl border-2', ringed ? toneClasses[ring!].ring : 'border-transparent')}>
      <View className="h-10 w-10 items-center justify-center rounded-xl bg-muted">
        <Icon size={19} color={colors['slate-600']} />
      </View>
    </View>
  );
}

/** Long-press sheet: Pay, Call, WhatsApp, Statement... as big rows. */
export function QuickActionSheet({
  visible,
  onClose,
  title,
  actions,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  actions: QuickAction[];
}) {
  const colors = useColors();
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      <View className="gap-1">
        {actions.map((action) => {
          const Icon = action.icon;
          const tone = action.tone ?? 'brand';
          return (
            <Pressable
              key={action.label}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                // Act once the sheet has slid away: navigating first freezes this
                // screen with its Modal still open on top of the next one.
                setTimeout(action.onPress, SHEET_CLOSE_MS);
              }}
              className="min-h-14 flex-row items-center gap-3 rounded-2xl px-2 active:bg-muted"
            >
              <View className={cn('h-10 w-10 items-center justify-center rounded-full', toneClasses[tone].soft)}>
                <Icon size={20} color={colors[toneColorKey[tone]]} />
              </View>
              <Text className="flex-1 font-sans-semibold text-base">{action.label}</Text>
              <ChevronRight size={18} color={colors['slate-400']} />
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}

/** Row-shaped placeholders while a list loads. */
export function EntityRowSkeleton({ count = 3 }: { count?: number }) {
  return (
    <View>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} className="flex-row items-center gap-3 bg-card px-4 py-3">
          <Skeleton className="bg-slate-200 h-11 w-11 rounded-full" />
          <View className="flex-1 gap-1.5">
            <Skeleton className="bg-slate-200 h-4 w-2/3 rounded-md" />
            <Skeleton className="bg-slate-200 h-3 w-1/3 rounded-md" />
          </View>
          <Skeleton className="bg-slate-200 h-4 w-16 rounded-md" />
        </View>
      ))}
    </View>
  );
}

/** Groups rows on one rounded surface with hairline dividers. */
export function RowGroup({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {items.map((child, index) => (
        <View key={index} className={cn(index > 0 && 'border-t border-border')}>
          {child}
        </View>
      ))}
    </View>
  );
}
