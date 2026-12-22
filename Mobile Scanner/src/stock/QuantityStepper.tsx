import { useEffect, useState } from 'react';
import { FONT_SCALE_CAP } from '../components/ui/text';
import { TextInput, View } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';

/**
 * − [ n ] + with a typed value; 56 dp targets for gloved hands. Follows
 * outside changes (scans) unless the field is mid-edit.
 */
export function QuantityStepper({
  value,
  min,
  label,
  onChange,
  size = 'large',
}: {
  value: number;
  min: number;
  label: string;
  onChange: (value: number) => void;
  size?: 'large' | 'compact';
}) {
  const colors = useColors();
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((previous) => (previous === '' || Number(previous) === value ? previous : String(value)));
  }, [value]);
  const box = size === 'large' ? 'h-14 w-14' : 'h-11 w-11';
  const button = (kind: 'minus' | 'plus') => {
    const disabled = kind === 'minus' && value <= min;
    const Icon = kind === 'minus' ? Minus : Plus;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={kind === 'minus' ? `One less, ${label}` : `One more, ${label}`}
        disabled={disabled}
        onPress={() => onChange(kind === 'minus' ? Math.max(min, value - 1) : value + 1)}
        className={cn(box, 'items-center justify-center rounded-2xl border border-border bg-card active:bg-muted', disabled && 'opacity-40')}
      >
        <Icon size={size === 'large' ? 24 : 18} color={colors.foreground} />
      </Pressable>
    );
  };
  return (
    <View className="flex-row items-center gap-2">
      {button('minus')}
      <TextInput
        maxFontSizeMultiplier={FONT_SCALE_CAP}
        accessibilityLabel={label}
        value={text}
        keyboardType="number-pad"
        onChangeText={(next) => {
          setText(next);
          if (/^\d+$/.test(next) && Number(next) >= min) onChange(Number(next));
        }}
        onBlur={() => setText(String(value))}
        className={cn(
          'rounded-2xl bg-muted text-center font-sans-bold text-foreground',
          size === 'large' ? 'h-14 w-24' : 'h-11 w-16'
        )}
        // Android's default input padding plus a Tailwind line height clipped the digit.
        style={{
          fontVariant: ['tabular-nums'],
          fontSize: size === 'large' ? 24 : 18,
          paddingVertical: 0,
          includeFontPadding: false,
          textAlignVertical: 'center',
        }}
      />
      {button('plus')}
    </View>
  );
}
