import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';
import { cn } from '../../lib/utils';
import { useColors } from '../../theme/ThemeProvider';
import { TextClassContext } from './text';

/**
 * Redesign button: a pill. One `default` (filled blue) per screen; `secondary`
 * is a soft tint, `outline` a hairline, `ghost` text-only. Themed for light
 * and dark through the colour variables.
 */
export const buttonVariants = cva(
  'flex-row items-center justify-center gap-2 rounded-full active:opacity-80',
  {
    variants: {
      variant: {
        default: 'bg-primary',
        success: 'bg-emerald-600',
        destructive: 'bg-destructive',
        outline: 'border border-border bg-card active:bg-muted',
        secondary: 'bg-accent active:bg-brand-100',
        soft: 'bg-muted active:bg-slate-200',
        dangerSoft: 'bg-red-50 active:bg-red-100',
        ghost: 'active:bg-muted',
        link: '',
      },
      size: {
        default: 'h-12 px-5',
        sm: 'h-9 px-3.5',
        lg: 'h-14 px-6',
        icon: 'h-12 w-12',
        iconSm: 'h-10 w-10',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export const buttonTextVariants = cva('font-sans-semibold text-base', {
  variants: {
    variant: {
      default: 'text-primary-foreground',
      success: 'text-white',
      destructive: 'text-white',
      outline: 'text-foreground',
      secondary: 'text-accent-foreground',
      soft: 'text-foreground',
      dangerSoft: 'text-red-700',
      ghost: 'text-foreground',
      link: 'text-primary underline',
    },
    size: { default: '', sm: 'text-sm', lg: 'text-lg', icon: '', iconSm: '' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

export type ButtonVariantName = NonNullable<VariantProps<typeof buttonVariants>['variant']>;
export type ButtonProps = ComponentProps<typeof Pressable> &
  VariantProps<typeof buttonVariants> & { className?: string; loading?: boolean };

/** Icon colour that matches a button variant's label colour. */
export function useButtonInk(variant: ButtonVariantName | null | undefined) {
  const colors = useColors();
  switch (variant ?? 'default') {
    case 'default':
    case 'success':
    case 'destructive':
      return '#ffffff';
    case 'secondary':
      return colors['accent-foreground']!;
    case 'dangerSoft':
      return colors['red-700']!;
    case 'link':
      return colors.primary!;
    default:
      return colors.foreground!;
  }
}

export function Button({ className, variant, size, loading, disabled, children, ...props }: ButtonProps) {
  const unavailable = Boolean(disabled || loading);
  const ink = useButtonInk(variant);
  return (
    <TextClassContext.Provider value={buttonTextVariants({ variant, size })}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: unavailable, busy: Boolean(loading) }}
        disabled={unavailable}
        className={cn(buttonVariants({ variant, size }), unavailable && 'opacity-50', className)}
        {...props}
      >
        {(state) => (
          <>
            {loading ? <ActivityIndicator size="small" color={ink} /> : null}
            {typeof children === 'function' ? children(state) : children}
          </>
        )}
      </Pressable>
    </TextClassContext.Provider>
  );
}
