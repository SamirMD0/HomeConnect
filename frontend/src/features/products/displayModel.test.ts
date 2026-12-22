import { expect, it } from 'vitest';
import { displayModel } from '../../../../shared/product-model';

it('shows the model, with SKU only as a fallback', () => {
  expect(displayModel({ model: ' M-2 ', sku: 'HC-1' })).toBe('M-2');
  expect(displayModel({ model: ' ', sku: 'HC-1' })).toBe('HC-1');
  expect(displayModel(null)).toBe('—');
});
