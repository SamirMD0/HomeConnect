import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductsTable } from './ProductsTable';
import type { Product } from '../types/product.types';

const noop = () => undefined;

describe('ProductsTable discounted price', () => {
  it('shows the net price as the main figure with the list price struck through', () => {
    const product = { id: 'p1', name: 'DF50', isActive: true, trackStock: false, stockStatus: 'NOT_TRACKED', price: '5.00', netPrice: '4.00', discount: '1.00' } as unknown as Product;
    const html = renderToStaticMarkup(
      <ProductsTable products={[product]} selectedIds={new Set()} canAdmin={false} onSelect={noop} onSelectAll={noop} onView={noop} onEdit={noop} onArchive={noop} onRestore={noop} />
    );
    expect(html).toContain('$4.00');
    expect(html).toMatch(/line-through[^>]*>\$5\.00/);
  });
});
