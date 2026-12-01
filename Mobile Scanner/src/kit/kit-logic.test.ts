import { describe, expect, it, vi } from 'vitest';

// The kit's helpers live beside React Native components; stub the RN imports.
vi.mock('react-native', () => ({}));
vi.mock('react-native-reanimated', () => ({}));
vi.mock('react-native-safe-area-context', () => ({}));
vi.mock('lucide-react-native', () => ({}));
vi.mock('../ui/Pressable', () => ({}));
vi.mock('../components/ui/text', () => ({}));
vi.mock('../components/ui/misc', () => ({}));
vi.mock('../theme/ThemeProvider', () => ({}));

const { heroFontSize, initialOf, shares } = await import('./tone');
const { groupByMonth, monthLabel } = await import('./Timeline');
const { progressOf } = await import('./ProgressRow');
const { kpiFontSize } = await import('./KpiStrip');
const { activeFilterCount, visibleOptions } = await import('./StatusChips');

describe('kit helpers', () => {
  it('shrinks hero figures as they get longer, never below 18', () => {
    expect(heroFontSize('$1,250.00', 36, 360)).toBe(36);
    expect(heroFontSize('$12,345,678.90', 36, 360)).toBeLessThan(36);
    expect(heroFontSize('$9'.repeat(40), 36, 360)).toBe(18);
  });

  it('fits KPI figures to the room, between 11 and 18', () => {
    expect(kpiFontSize('$0.00', 200)).toBe(18);
    expect(kpiFontSize('$12,345,678.90', 79)).toBe(11);
    expect(kpiFontSize('$9,340.00', 100)).toBeLessThanOrEqual(18);
  });

  it('takes the first letter of Latin and Arabic names', () => {
    expect(initialOf(' rami ')).toBe('R');
    expect(initialOf('FRIGO BASE')).toBe('FB');
    expect(initialOf('محمد')).toBe('م');
    // "ال" is skipped; a lone alef (reads like "1") never stands alone.
    expect(initialOf('احمد البراج')).toBe('اب');
    expect(initialOf('ابو مرح')).toBe('ام');
    expect(initialOf('احمد')).toBe('اح');
    expect(initialOf('')).toBe('?');
    expect(initialOf('Elie - DOMINO')).toBe('ED');
  });

  it('turns PC amount strings into bar shares without failing on bad input', () => {
    expect(shares(['1,000', '3000'])).toEqual([0.25, 0.75]);
    expect(shares(['0', '0'])).toEqual([0, 0]);
    expect(shares(['x', '-5', 10])).toEqual([0, 0, 1]);
  });

  it('groups timeline entries by month, newest month first, keeping order inside', () => {
    const entries = [
      { id: 'a', date: '2026-10-02', title: 'a', amount: '1' },
      { id: 'b', date: '2026-11-26', title: 'b', amount: '1' },
      { id: 'c', date: '2026-11-12', title: 'c', amount: '1' },
    ];
    expect(groupByMonth(entries).map(([month, rows]) => [month, rows.map((row) => row.id)])).toEqual([
      ['2026-11', ['b', 'c']],
      ['2026-10', ['a']],
    ]);
    expect(monthLabel('2026-11')).toMatch(/November 2026/);
  });

  it('clamps progress and survives a zero total', () => {
    expect(progressOf(4, 12)).toBeCloseTo(1 / 3);
    expect(progressOf('300', '900')).toBeCloseTo(1 / 3);
    expect(progressOf(5, 0)).toBe(0);
    expect(progressOf(20, 10)).toBe(1);
  });

  it('counts filters that differ from their defaults', () => {
    expect(activeFilterCount({ a: '1', b: 'x' }, { a: '1', b: 'y' })).toBe(1);
  });

  it('filters brand chips locally with Any and the selected one first', () => {
    const options = [
      { value: '', label: 'Any' },
      { value: 'b', label: 'Bosch' },
      { value: 's', label: 'Samsung' },
      { value: 'l', label: 'LG' },
    ];
    expect(visibleOptions(options, 's', '').map((o) => o.value)).toEqual(['', 's', 'b', 'l']);
    expect(visibleOptions(options, 's', 'bo').map((o) => o.value)).toEqual(['', 's', 'b']);
    expect(visibleOptions(options, undefined, 'zz').map((o) => o.value)).toEqual(['']);
  });
});
