import { describe, expect, it } from 'vitest';
import { createProductPayload, editForm, emptyProductForm, pricingPayload, updateProductPayload, type EditableProduct } from './product-model';

const product: EditableProduct = { id: 'p1', name: 'Kettle', model: 'K-1', brand: 'Acme', categoryId: null, barcode: '6291041500213',
  price: '25.00', discount: null, notes: null };

describe('product forms', () => {
  it('keeps the scanned barcode and sends only filled fields', () => {
    const form = { ...emptyProductForm('6291041500213'), name: ' Kettle ', model: 'K-1', price: '1,250.5' };
    expect(createProductPayload(form, 'EMPLOYEE')).toEqual({ name: 'Kettle', model: 'K-1', barcode: '6291041500213', price: '1250.5' });
    // Only an admin chooses whether the stock is counted.
    expect(createProductPayload(form, 'ADMIN')).toMatchObject({ trackStock: true });
    expect(createProductPayload({ ...form, trackStock: false }, 'ADMIN')).not.toHaveProperty('trackStock');
  });

  it('asks for a name and a model, and a barcode and price the PC can take', () => {
    const form = { ...emptyProductForm(), name: 'Kettle', model: 'K-1' };
    for (const bad of [{ name: ' ' }, { model: '' }, { barcode: 'ab' }, { barcode: 'has space' }, { price: '1.234' }, { price: 'abc' }])
      expect(() => createProductPayload({ ...form, ...bad }, 'ADMIN')).toThrow();
  });

  it('sends only what the admin changed, clearing with null', () => {
    const form = editForm(product);
    expect(() => updateProductPayload(product, form)).toThrow(/Nothing changed/);
    expect(() => updateProductPayload(product, { ...form, price: '25' })).toThrow(/Nothing changed/);
    expect(updateProductPayload(product, { ...form, price: '30', brand: '', discount: '2' }))
      .toEqual({ productId: 'p1', price: '30', brand: null, discount: '2' });
  });

  it('needs a cost, and no reason, for the price section', () => {
    expect(pricingPayload('p1', '18', 'new supplier price')).toEqual({ productId: 'p1', costPrice: '18', reason: 'new supplier price' });
    expect(pricingPayload('p1', '18', '  ')).toEqual({ productId: 'p1', costPrice: '18' });
    expect(() => pricingPayload('p1', '', 'new supplier price')).toThrow(/cost price/);
  });
});
