import { View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { Avatar, NAME_STYLE } from './EntityRow';
import { StatusPill } from './StatusPill';
import { toneClasses, toneColorKey, type KitTone } from './tone';

export type ContactAction = { label: string; icon: LucideIcon; onPress: () => void };

/**
 * Profile identity: avatar, name, status chips and one meta line, with
 * contact actions as icons (not a Contact card).
 */
export function ProfileHeader({
  name,
  meta,
  chips = [],
  ring,
  contacts = [],
}: {
  name: string;
  /** "Barja · since 2021". */
  meta?: string;
  chips?: { label: string; tone: KitTone }[];
  ring?: KitTone;
  contacts?: ContactAction[];
}) {
  const colors = useColors();
  return (
    <View className="flex-row items-center gap-3">
      <Avatar name={name} ring={ring} size={52} />
      <View className="min-w-0 flex-1 gap-1">
        <Text accessibilityRole="header" numberOfLines={2} className="font-sans-bold text-xl" style={NAME_STYLE}>
          {name}
        </Text>
        {meta ? (
          <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
            {meta}
          </Text>
        ) : null}
        {chips.length ? (
          <View className="flex-row flex-wrap gap-1.5">
            {chips.map((chip) => (
              <StatusPill key={chip.label} label={chip.label} tone={chip.tone} />
            ))}
          </View>
        ) : null}
      </View>
      {contacts.map((contact) => {
        const Icon = contact.icon;
        return (
          <Pressable
            key={contact.label}
            accessibilityRole="button"
            accessibilityLabel={contact.label}
            onPress={contact.onPress}
            className="h-11 w-11 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
          >
            <Icon size={19} color={colors.foreground} />
          </Pressable>
        );
      })}
    </View>
  );
}

export type RowAction = { label: string; icon: LucideIcon; onPress: () => void; tone?: KitTone; disabled?: boolean };

/** Round action buttons under a hero (Pay · Order · Statement · Prepaid). */
export function ActionRow({ actions }: { actions: RowAction[] }) {
  const colors = useColors();
  return (
    <View className="flex-row justify-between gap-2">
      {actions.slice(0, 5).map((action, index) => {
        const Icon = action.icon;
        const tone = action.tone ?? (index === 0 ? 'brand' : 'neutral');
        const primary = index === 0 && !action.tone;
        return (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityState={{ disabled: Boolean(action.disabled) }}
            disabled={action.disabled}
            onPress={action.onPress}
            className={cn('flex-1 items-center gap-1.5', action.disabled && 'opacity-40')}
          >
            {({ pressed }) => (
              <>
                <View
                  className={cn(
                    'h-14 w-14 items-center justify-center rounded-full',
                    primary ? 'bg-primary' : toneClasses[tone].soft,
                    pressed && 'opacity-75'
                  )}
                >
                  <Icon size={22} color={primary ? colors['primary-foreground'] : colors[toneColorKey[tone]]} />
                </View>
                <Text numberOfLines={1} className="font-sans-semibold text-xs">
                  {action.label}
                </Text>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
