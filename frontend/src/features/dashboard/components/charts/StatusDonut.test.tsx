import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusDonut } from './StatusDonut';

describe('StatusDonut', () => {
  it('shows a calm empty state instead of a blank ring when nothing is counted', () => {
    const html = renderToStaticMarkup(
      <StatusDonut unit="orders" rows={[{ key: 'PAID', label: 'Paid / مدفوع', count: 0, color: 'var(--viz-aqua)' }]} />
    );
    expect(html).toContain('Nothing to show for this range');
  });

  it('lists each status with its count and share', () => {
    const html = renderToStaticMarkup(
      <StatusDonut
        unit="orders"
        rows={[
          { key: 'UNPAID', label: 'Unpaid / غير مدفوع', count: 1, color: 'var(--viz-orange)' },
          { key: 'PAID', label: 'Paid / مدفوع', count: 3, color: 'var(--viz-aqua)' },
        ]}
      />
    );
    expect(html).toContain('>Unpaid<');
    expect(html).toContain('>25%<');
    expect(html).toContain('>75%<');
  });
});
