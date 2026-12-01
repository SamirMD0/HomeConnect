import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { channels, cssVars, palettes } from './palette';

const css = readFileSync(resolve(__dirname, '../../global.css'), 'utf8');
const block = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));

/** WCAG relative luminance contrast. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, b2] = channels(hex).split(' ').map((n) => {
      const c = Number(n) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b2!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('theme palette', () => {
  it('keeps global.css in sync with the palette', () => {
    for (const [name, selector] of [['light', ':root {'], ['dark', '.dark:root {']] as const)
      for (const [key, value] of Object.entries(cssVars(name))) expect(block(selector)).toContain(`${key}: ${value};`);
  });
  it('keeps body text and muted text readable in both themes', () => {
    for (const name of ['light', 'dark'] as const) {
      const p = palettes[name];
      expect(contrast(p.foreground!, p.background!)).toBeGreaterThan(12);
      expect(contrast(p.foreground!, p.card!)).toBeGreaterThan(12);
      expect(contrast(p['muted-foreground']!, p.card!)).toBeGreaterThan(4.5);
      expect(contrast(p['primary-foreground']!, p.primary!)).toBeGreaterThan(3);
    }
  });
});
