import { forwardRef, useState } from 'react';
import { Pressable, TextInput, type TextInputProps, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { cn } from '../lib/utils';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { useColors } from '../theme/ThemeProvider';

export interface TextFieldProps extends TextInputProps {
  label: string;
  /** Adds a red asterisk; screen readers hear "required". */
  required?: boolean;
  hint?: string;
  /** Replaces the hint and turns the edge red. */
  error?: string | null;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Visually hide the label (search boxes); screen readers still read it. */
  hideLabel?: boolean;
}

/**
 * Redesign field: filled, borderless until focus (blue ring), label above.
 * `secureTextEntry` adds a show/hide eye.
 */
export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField(
  { label, required, hint, error, icon, hideLabel, secureTextEntry, style, onFocus, onBlur, editable = true, ...props },
  ref
) {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const secure = Boolean(secureTextEntry);
  return (
    <View className="gap-1.5">
      {hideLabel ? null : (
        <Text className="font-sans-medium text-sm text-muted-foreground">
          {label}
          {required ? <Text className="text-danger"> *</Text> : null}
        </Text>
      )}
      <View
        className={cn(
          'min-h-12 flex-row items-center gap-2.5 rounded-xl border px-3.5',
          focused ? 'border-ring bg-card' : 'border-transparent bg-muted',
          error && 'border-danger',
          !editable && 'opacity-60'
        )}
      >
        {icon ? <Ionicons name={icon} size={19} color={colors['muted-foreground']} accessible={false} /> : null}
        <TextInput
          maxFontSizeMultiplier={FONT_SCALE_CAP}
          ref={ref}
          {...props}
          editable={editable}
          secureTextEntry={secure && !revealed}
          accessibilityLabel={`${label}${required ? ', required' : ''}`}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors['slate-400']}
          selectionColor={colors.primary}
          cursorColor={colors.primary}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            { flex: 1, minHeight: 46, paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center', fontSize: 16, fontFamily: 'PlusJakartaSans_400Regular', color: colors.foreground },
            style,
          ]}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            onPress={() => setRevealed((value) => !value)}
            hitSlop={8}
            className="-mr-2 h-10 w-10 items-center justify-center"
          >
            <Ionicons
              name={revealed ? 'eye-outline' : 'eye-off-outline'}
              size={21}
              color={colors['muted-foreground']}
              accessible={false}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text accessibilityRole="alert" className="text-xs text-danger">
          {error}
        </Text>
      ) : hint ? (
        <Text className="text-xs text-muted-foreground">{hint}</Text>
      ) : null}
    </View>
  );
});
