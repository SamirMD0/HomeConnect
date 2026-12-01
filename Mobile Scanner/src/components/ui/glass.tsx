import type { PropsWithChildren } from 'react';
import { View, type ViewProps, type ViewStyle } from 'react-native';
import { cn } from '../../lib/utils';

/**
 * Redesign (2026-11-28): flat surfaces instead of the PC's glass shell. The
 * names stay so existing screens keep compiling.
 *
 * GlassBackdrop: the page colour behind every screen (themed).
 */
export function GlassBackdrop({ children }: PropsWithChildren) {
  return <View className="flex-1 overflow-hidden bg-background">{children}</View>;
}

/** GlassPanel: a solid bar surface (header, tab bar) with a hairline edge. */
export function GlassPanel({
  children,
  style,
  className,
  ...props
}: ViewProps & { style?: ViewStyle | ViewStyle[]; className?: string }) {
  return (
    <View className={cn('overflow-hidden border-border bg-card', className)} style={style} {...props}>
      {children}
    </View>
  );
}
