import { forwardRef, useState } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
import { Eye, EyeOff, type LucideIcon } from 'lucide-react-native';
import { cn } from '../../lib/utils';
import { useColors } from '../../theme/ThemeProvider';
import { Text, FONT_SCALE_CAP } from './text';

export type InputProps = TextInputProps & {
  className?: string;
  label?: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
  icon?: LucideIcon;
};

/**
 * shadcn Input with an optional label above, leading icon, password eye and
 * an error under it. White field, slate border, blue ring on focus (PC style).
 */
export const Input = forwardRef<TextInput, InputProps>(function Input(
  { className, label, required, error, hint, icon: Icon, secureTextEntry, editable = true, onFocus, onBlur, ...props },
  ref
) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const colors = useColors();
  return (
    <View className="gap-1.5">
      {label ? (
        <Text className="font-sans-semibold text-sm text-muted-foreground">
          {label}
          {required ? <Text className="text-danger"> *</Text> : null}
        </Text>
      ) : null}
      <View
        className={cn(
          'h-12 flex-row items-center gap-2.5 rounded-xl border bg-muted px-3.5',
          focused ? 'border-ring bg-card' : 'border-transparent',
          error && 'border-danger',
          !editable && 'opacity-60',
          className
        )}
      >
        {Icon ? <Icon size={18} color={colors['muted-foreground']} /> : null}
        <TextInput
          maxFontSizeMultiplier={FONT_SCALE_CAP}
          ref={ref}
          editable={editable}
          secureTextEntry={Boolean(secureTextEntry) && !revealed}
          accessibilityLabel={label ? `${label}${required ? ', required' : ''}` : props.placeholder}
          placeholderTextColor={colors['slate-400']}
          selectionColor={colors.primary}
          cursorColor={colors.primary}
          className="h-full flex-1 font-sans text-base text-foreground"
          style={{ paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' }}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...props}
        />
        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
            hitSlop={10}
            onPress={() => setRevealed((value) => !value)}
          >
            {revealed ? <EyeOff size={20} color={colors['muted-foreground']} /> : <Eye size={20} color={colors['muted-foreground']} />}
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-danger">
          {error}
        </Text>
      ) : hint ? (
        <Text className="text-sm text-muted-foreground">{hint}</Text>
      ) : null}
    </View>
  );
});
