import { useEffect, useState } from 'react';
import { Animated, Platform, View, type ViewProps } from 'react-native';
import { cn } from '../../lib/utils';

type Props = ViewProps & { className?: string };

/** shadcn Separator. */
export function Separator({ className, orientation = 'horizontal', ...props }: Props & { orientation?: 'horizontal' | 'vertical' }) {
  return (
    <View
      accessibilityRole="none"
      className={cn('bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
      {...props}
    />
  );
}

/** shadcn Skeleton: a soft pulse while data loads. */
export function Skeleton({ className, ...props }: Props) {
  const [opacity] = useState(() => new Animated.Value(0.5));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View style={{ opacity }}>
      <View className={cn('rounded-xl bg-muted', className)} {...props} />
    </Animated.View>
  );
}
