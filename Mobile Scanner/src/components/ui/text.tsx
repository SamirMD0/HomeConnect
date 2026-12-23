import * as Slot from '@rn-primitives/slot';
import { createContext, useContext } from 'react';
import { Text as RNText, type TextProps } from 'react-native';
import { cn } from '../../lib/utils';

import { FONT_SCALE_CAP } from './font-scale';

export { FONT_SCALE_CAP };

/** Android adds invisible space above and below glyphs; it pushes labels low in pills. */
const NO_FONT_PADDING = { includeFontPadding: false } as const;

/** Lets a parent (Button, Badge) set the text style of the labels inside it. */
export const TextClassContext = createContext<string | undefined>(undefined);

/**
 * shadcn Text. Plus Jakarta Sans like the PC; Arabic falls back to the
 * system face, which renders it natively. Weight comes from the font family
 * classes (`font-sans-semibold`), because Android does not synthesise weights
 * for custom fonts.
 */
export function Text({ className, asChild = false, style, ...props }: TextProps & { className?: string; asChild?: boolean }) {
  const inherited = useContext(TextClassContext);
  const Component = asChild ? Slot.Text : RNText;
  return (
    <Component
      maxFontSizeMultiplier={FONT_SCALE_CAP}
      className={cn('font-sans text-base text-foreground', inherited, className)}
      style={style ? [NO_FONT_PADDING, style] : NO_FONT_PADDING}
      {...props}
    />
  );
}
