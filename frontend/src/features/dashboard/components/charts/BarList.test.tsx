import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BarList } from './BarList';

const rows = [
  { key: 'a', label: 'Draft / مسودة', value: 2 },
  { key: 'b', label: 'Confirmed / مؤكد', value: 6 },
  { key: 'c', label: 'Cancelled / ملغى', value: 0 },
];

function widths(html: string) {
  return [...html.matchAll(/data-bar="([^"]+)"[^>]*style="width:([\d.]+)%/g)].map((match) => [match[1], Number(match[2])]);
}

describe('BarList', () => {
  it('keeps the given order and sizes bars against the largest value', () => {
    const html = renderToStaticMarkup(<BarList rows={rows} color="var(--viz-aqua)" />);
    expect(widths(html)).toEqual([
      ['a', 33.3],
      ['b', 100],
      ['c', 0],
    ]);
  });

  it('can rank rows by value and hide empty ones', () => {
    const html = renderToStaticMarkup(<BarList rows={rows} color="var(--viz-aqua)" sort hideZero />);
    expect(widths(html).map(([key]) => key)).toEqual(['b', 'a']);
    expect(html).not.toContain('Cancelled');
  });

  it('splits bilingual labels and formats values', () => {
    const html = renderToStaticMarkup(
      <BarList rows={[{ key: 'x', label: 'Draft / مسودة', value: 1500 }]} color="var(--viz-blue)" formatValue={(v) => `$${v}`} />
    );
    expect(html).toContain('>Draft<');
    expect(html).toMatch(/dir="rtl"[^>]*>مسودة</);
    expect(html).toContain('>$1500<');
  });

  it('shows a calm empty state when every value is zero', () => {
    const html = renderToStaticMarkup(<BarList rows={[{ key: 'z', label: 'None', value: 0 }]} color="var(--viz-blue)" hideZero />);
    expect(html).toContain('Nothing to show for this range');
  });
});
