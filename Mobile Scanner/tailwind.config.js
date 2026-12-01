/**
 * Tailwind (NativeWind) theme for the phone app. Every colour is a CSS
 * variable from src/theme/palette.ts, so classes flip between the light and
 * dark themes (ThemeProvider sets the variables; global.css holds the light
 * defaults). Light values still come from the PC theme via
 * shared/design-tokens.json.
 */
const STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const SCALES = ['slate', 'brand', 'blue', 'emerald', 'green', 'amber', 'orange', 'red', 'sky'];
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const scales = Object.fromEntries(
  SCALES.map((scale) => [scale, Object.fromEntries(STEPS.map((step) => [step, v(`${scale}-${step}`)]))])
);

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        ...scales,
        background: v('background'),
        foreground: v('foreground'),
        border: v('border'),
        input: v('input'),
        ring: v('ring'),
        primary: { DEFAULT: v('primary'), foreground: v('primary-foreground') },
        card: { DEFAULT: v('card'), foreground: v('card-foreground') },
        popover: { DEFAULT: v('popover'), foreground: v('popover-foreground') },
        muted: { DEFAULT: v('muted'), foreground: v('muted-foreground') },
        accent: { DEFAULT: v('accent'), foreground: v('accent-foreground') },
        destructive: { DEFAULT: v('destructive'), foreground: '#ffffff' },
        secondary: { DEFAULT: v('slate-100'), foreground: v('slate-900') },
        success: v('success'),
        warning: v('warning'),
        danger: v('danger'),
        info: v('info'),
      },      // Same family as the PC; the regular face for body, bold faces by weight.
      // Named sans-<weight> so they never clash with Tailwind's font-bold weights.
      fontFamily: {
        sans: ['PlusJakartaSans_400Regular'],
        'sans-medium': ['PlusJakartaSans_500Medium'],
        'sans-semibold': ['PlusJakartaSans_600SemiBold'],
        'sans-bold': ['PlusJakartaSans_700Bold'],
        'sans-extrabold': ['PlusJakartaSans_800ExtraBold'],
      },
      borderRadius: { lg: 12, xl: 16, '2xl': 20, '3xl': 26 },
    },
  },
  plugins: [],
};
