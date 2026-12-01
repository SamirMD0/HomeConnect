/**
 * Light and dark palettes for the redesign (docs/superpowers/specs/
 * 2026-11-28-mobile-redesign-design.md). Every colour Tailwind knows is a CSS
 * variable (`rgb(var(--slate-50) / <alpha-value>)`), so existing classes like
 * `bg-slate-50` or `text-brand-700` flip with the theme.
 *
 * Light = the PC tokens (shared/design-tokens.json). Dark = the same ramps
 * reversed (50 <-> 950: tints become deep tints, text shades become light),
 * with a tuned neutral ramp and tuned roles for contrast on near-black.
 */
import tokens from '../../../shared/design-tokens.json';

export type ThemeName = 'light' | 'dark';
export const STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;
export const SCALES = ['slate', 'brand', 'blue', 'emerald', 'green', 'amber', 'orange', 'red', 'sky'] as const;
export const ROLES = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground',
  'destructive', 'border', 'input', 'ring', 'success', 'warning', 'danger', 'info',
] as const;

type Scale = Record<(typeof STEPS)[number], string>;
const source = tokens.colors as unknown as Record<string, Scale | string>;
const scale = (name: string) => source[name] as Scale;
const role = (name: string) => source[name] as string;

/** Neutral ramp for dark: surfaces just above the background, readable greys. */
const darkSlate: Scale = {
  '50': '#151C21', '100': '#1A2228', '200': '#232D34', '300': '#34424A', '400': '#56666F',
  '500': '#8395A0', '600': '#A4B3BB', '700': '#C2CDD3', '800': '#D9E1E5', '900': '#EBF0F2', '950': '#F6F9FA',
};
const reversed = (ramp: Scale): Scale =>
  Object.fromEntries(STEPS.map((step, index) => [step, ramp[STEPS[STEPS.length - 1 - index]!]])) as Scale;

const lightRoles: Record<(typeof ROLES)[number], string> = {
  ...(Object.fromEntries(ROLES.map((name) => [name, role(name)])) as Record<(typeof ROLES)[number], string>),
  // Flat surfaces: a quieter page colour and hairline borders.
  background: '#F2F5F7',
  muted: '#EEF2F5',
  border: '#E2E9ED',
};
const darkRoles: Record<(typeof ROLES)[number], string> = {
  background: '#0A0E11', foreground: '#E8EEF1',
  card: '#12181D', 'card-foreground': '#E8EEF1',
  popover: '#181F25', 'popover-foreground': '#E8EEF1',
  primary: '#3D8FEA', 'primary-foreground': '#FFFFFF',
  muted: '#182027', 'muted-foreground': '#93A3AB',
  accent: '#13263A', 'accent-foreground': '#8DC1F6',
  destructive: '#E0475F', border: '#222C33', input: '#2C3840', ring: '#4E9BF0',
  success: '#2FB686', warning: '#F89E47', danger: '#E9556F', info: '#33B8DF',
};

/** Hex colours by Tailwind name (`slate-500`, `primary`, ...). */
export const palettes: Record<ThemeName, Record<string, string>> = {
  light: build((name) => scale(name), lightRoles),
  dark: build((name) => (name === 'slate' ? darkSlate : reversed(scale(name))), darkRoles),
};

function build(ramp: (name: string) => Scale, roles: Record<string, string>) {
  const out: Record<string, string> = { white: '#FFFFFF', black: '#000000' };
  for (const name of SCALES) for (const step of STEPS) out[`${name}-${step}`] = ramp(name)[step];
  return { ...out, ...roles };
}

/** `#1A6FC9` -> `26 111 201`, the form `rgb(var(--x) / <alpha-value>)` needs. */
export function channels(hex: string) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).join(' ');
}

/** CSS variables for a theme: `{ '--slate-50': '247 250 252', ... }`. */
export function cssVars(name: ThemeName) {
  return Object.fromEntries(
    Object.entries(palettes[name])
      .filter(([key]) => key !== 'white' && key !== 'black')
      .map(([key, hex]) => [`--${key}`, channels(hex)])
  );
}
