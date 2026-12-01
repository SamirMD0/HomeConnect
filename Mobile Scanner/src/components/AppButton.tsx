import Ionicons from '@expo/vector-icons/Ionicons';
import type { ViewStyle } from 'react-native';
import { cloudMode } from '../offline/cloud-mode';
import { CLOUD_WRITE_NOTE } from '../offline/cloud-policy';
import { Button, useButtonInk, type ButtonVariantName } from './ui/button';
import { Text } from './ui/text';

/**
 * Kept for existing screens; renders the redesign Button (a pill).
 * - primary: the one filled action on a screen (brand blue).
 * - success: money in or done (green fill), e.g. Save & print.
 * - danger: destructive. Filled red only inside an action bar (`solid`), soft otherwise.
 * - tonal: an important secondary action (soft blue).
 * - secondary: outlined neutral.
 * - ghost: text-only, for low-weight actions like "Keep it".
 */
export type ButtonVariant = 'primary' | 'success' | 'danger' | 'tonal' | 'secondary' | 'ghost';

interface AppButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  cloudWrite?: boolean;
  loading?: boolean;
  variant?: ButtonVariant;
  /** Filled red for danger (action bars); default is the soft danger style. */
  solid?: boolean;
  style?: ViewStyle;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Round icon-only button; `label` becomes the accessible name. */
  iconOnly?: boolean;
}

const variants: Record<ButtonVariant, ButtonVariantName> = {
  primary: 'default',
  success: 'success',
  danger: 'dangerSoft',
  tonal: 'secondary',
  secondary: 'outline',
  ghost: 'ghost',
};

export function AppButton({
  label,
  onPress,
  disabled = false,
  cloudWrite = false,
  loading = false,
  variant = 'primary',
  solid = false,
  style,
  icon,
  iconOnly = false,
}: AppButtonProps) {
  const cloudDisabled = cloudMode() && cloudWrite;
  const kind = variant === 'danger' && solid ? 'destructive' : variants[variant];
  const ink = useButtonInk(kind);
  return (
    <>
      <Button
        variant={kind}
        size={iconOnly ? 'icon' : 'default'}
        accessibilityLabel={label}
        accessibilityHint={cloudDisabled ? CLOUD_WRITE_NOTE : undefined}
        disabled={disabled || cloudDisabled}
        loading={loading}
        onPress={onPress}
        style={style}
      >
        {icon && !loading ? <Ionicons name={icon} size={iconOnly ? 22 : 19} color={ink} accessible={false} /> : null}
        {iconOnly ? null : <Text>{label}</Text>}
      </Button>
      {cloudDisabled && <Text className="text-xs text-muted-foreground">{CLOUD_WRITE_NOTE}</Text>}
    </>
  );
}
