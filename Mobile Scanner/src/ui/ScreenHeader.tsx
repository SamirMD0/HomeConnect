import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { useColors } from '../theme/ThemeProvider';

/**
 * Stack screen header: round back button, left-aligned title, optional right
 * slot (the bell). Android's system Back still works; this is the visible twin.
 */
export function ScreenHeader({
  title,
  onBack,
  right,
  topInset = true,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
  /** False under another header that already clears the status bar (tab stacks). */
  topInset?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  return (
    <View className="border-b border-border bg-background" style={{ paddingTop: topInset ? insets.top : 0 }}>
      <View className="h-14 flex-row items-center gap-2 px-3">
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onBack}
            hitSlop={4}
            className="h-10 w-10 items-center justify-center rounded-full bg-muted active:bg-slate-200"
          >
            <ChevronLeft size={22} color={colors.foreground} />
          </Pressable>
        ) : null}
        {/* Two lines before truncating: long report names next to header icons. */}
        <Text accessibilityRole="header" numberOfLines={2} className="flex-1 font-sans-bold text-lg leading-6">
          {title}
        </Text>
        {right ? <View className="flex-row items-center">{right}</View> : null}
      </View>
    </View>
  );
}

/** Large left-aligned page title with an optional quiet subtitle. */
export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View className="gap-0.5">
      <Text accessibilityRole="header" className="font-sans-bold text-2xl">
        {title}
      </Text>
      {subtitle ? <Text className="text-sm text-muted-foreground">{subtitle}</Text> : null}
    </View>
  );
}
