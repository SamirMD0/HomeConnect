import { Text } from 'react-native';
import { FONT_SCALE_CAP } from '../components/ui/text';
import { theme } from '../theme';
export function FigureUpdated({ at }: { at?: string }) {
  return at ? (
    <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={{ color: theme.colors.muted, fontSize: 12 }}>
      Last updated {new Date(at).toLocaleString()}
    </Text>
  ) : null;
}
