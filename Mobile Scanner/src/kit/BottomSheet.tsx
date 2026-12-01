import { useEffect, useState, type ReactNode } from 'react';
import { Modal, ScrollView, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text } from '../components/ui/text';
import { useColors } from '../theme/ThemeProvider';

const DURATION = 220;
/** How long the sheet takes to slide away; act after this when an action navigates. */
export const SHEET_CLOSE_MS = DURATION;

/**
 * Tap-to-close bottom sheet: Modal + reanimated slide, no gesture library
 * (so it ships over the air). The sheet slides out before the Modal closes.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  footer,
  scrollable = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Docked under the content (Clear / Apply). */
  footer?: ReactNode;
  scrollable?: boolean;
}) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: DURATION, easing: Easing.out(Easing.cubic) });
      return;
    }
    progress.value = withTiming(0, { duration: DURATION - 60, easing: Easing.in(Easing.cubic) });
    const timer = setTimeout(() => setMounted(false), DURATION - 40);
    return () => clearTimeout(timer);
  }, [visible, progress]);
  const backdrop = useAnimatedStyle(() => ({ opacity: progress.value }));
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - progress.value) * 420 }] }));
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View className="flex-1 justify-end">
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }, backdrop]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            className="flex-1 bg-black/40"
          />
        </Animated.View>
        <Animated.View style={[{ maxHeight: height * 0.88 }, sheet]}>
          <SafeAreaView
            edges={['bottom']}
            accessibilityViewIsModal
            className="rounded-t-3xl border border-border bg-card"
            style={{ maxHeight: height * 0.88 }}
          >
            <View className="mt-2.5 h-1 w-10 self-center rounded-full bg-slate-300" />
            {title ? (
              <View className="flex-row items-center gap-2 pl-5 pr-2 pt-1">
                <Text accessibilityRole="header" numberOfLines={1} className="flex-1 font-sans-bold text-lg" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                  {title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={onClose}
                  hitSlop={6}
                  className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
                >
                  <X size={22} color={colors.foreground} />
                </Pressable>
              </View>
            ) : (
              <View className="h-3" />
            )}
            {scrollable ? (
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-5 pb-4 pt-2">
                {children}
              </ScrollView>
            ) : (
              <View className="shrink px-5 pb-4 pt-2">{children}</View>
            )}
            {footer ? <View className="flex-row gap-3 border-t border-border px-5 py-3">{footer}</View> : null}
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}
