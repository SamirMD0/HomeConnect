import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductBalances } from './ProductStockBadge';
import type { Product } from '../types/product.types';

const product = (stock: Product['stock'], status: Product['stockStatus'] = 'IN_STOCK') =>
  ({ trackStock: true, stockQuantity: 9, stockStatus: status, stock }) as Product;
const branch = (id: string, quantity: number, opened = true) => ({
  branchId: id,
  name: `Branch ${id}`,
  isActive: true,
  quantity,
  openedAt: opened ? '2026-01-01' : null,
});

describe('ProductBalances', () => {
  it('lists every branch with its quantity and the total', () => {
    const html = renderToStaticMarkup(
      <ProductBalances product={product({ quantity: 5, total: 7, branches: [branch('A', 5), branch('B', 0), branch('C', 2)] })} />
    );
    for (const name of ['Branch A', 'Branch B', 'Branch C', 'Total']) expect(html).toContain(name);
    expect(html).toContain('>7<');
    expect(html).toContain('text-slate-400'); // the zero branch is muted
    expect(html).not.toContain('Not in a branch');
  });
  it('shows a dash with a hint for a branch that was never counted', () => {
    const html = renderToStaticMarkup(
      <ProductBalances product={product({ quantity: 0, total: 0, branches: [branch('A', 0, false)] }, 'NOT_COUNTED')} />
    );
    expect(html).toContain('Not counted yet');
    expect(html).toContain('>–<');
  });
  it('keeps the rest behind a button after four branches', () => {
    const branches = ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => branch(id, 1));
    const html = renderToStaticMarkup(<ProductBalances product={product({ quantity: 6, total: 6, branches })} />);
    expect(html).toContain('Branch D');
    expect(html).not.toContain('Branch E');
    expect(html).toContain('2 more');
  });
  it('shows nothing for an untracked product', () => {
    expect(renderToStaticMarkup(<ProductBalances product={{ ...product(undefined), trackStock: false }} />)).toContain('-');
  });
});
