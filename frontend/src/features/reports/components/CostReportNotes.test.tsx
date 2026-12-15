import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CostReportNotes } from './CostReportNotes';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { role: auth.role } }) }));

const text = (count: number) => renderToStaticMarkup(<CostReportNotes summary={{ costBasis: 'ACTUAL', productsWithoutCost: count }} />)
  .replace(/<[^>]+>/g, '');

describe('CostReportNotes', () => {
  it('warns how many sold products have no cost', () => {
    expect(text(3)).toContain('3 sold products have no cost');
  });
  it('uses the singular for one product', () => {
    expect(text(1)).toContain('1 sold product has no cost');
  });
  it('shows no warning when every sold product has a cost', () => {
    expect(text(0)).not.toContain('no cost');
  });
});
