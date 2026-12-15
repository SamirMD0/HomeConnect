/** Phone forms for products. Barcode uniqueness, roles and pricing rules stay on the shop PC. */
export interface ProductForm { name: string; model: string; brand: string; categoryId: string; barcode: string; price: string; discount: string; notes: string; trackStock: boolean }
export const emptyProductForm = (barcode = ''): ProductForm =>
  ({ name: '', model: '', brand: '', categoryId: '', barcode, price: '', discount: '', notes: '', trackStock: true });

/** The PC's own money strings; commas the phone keyboard may type are dropped. */
function money(text: string, label: string) {
  const value = text.replace(/,/g, '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) throw new Error(`Enter the ${label} as a number, with at most 2 decimals.`);
  return value;
}
function checked(form: ProductForm) {
  if (!form.name.trim()) throw new Error('Enter the name.');
  if (!form.model.trim()) throw new Error('Enter the model.');
  const barcode = form.barcode.trim();
  if (barcode && !/^[A-Za-z0-9-]{4,64}$/.test(barcode)) throw new Error('A barcode has 4 to 64 letters, digits or dashes.');
  return { name: form.name.trim(), model: form.model.trim(), barcode };
}

export interface CreateProductPayload {
  name: string; model: string; barcode?: string; brand?: string; categoryId?: string; price?: string; notes?: string; trackStock?: boolean;
}
export function createProductPayload(form: ProductForm, role: string): CreateProductPayload {
  const { name, model, barcode } = checked(form);
  const brand = form.brand.trim(), notes = form.notes.trim();
  return {
    name, model, ...(barcode ? { barcode } : {}), ...(brand ? { brand } : {}), ...(form.categoryId ? { categoryId: form.categoryId } : {}),
    ...(form.price.trim() ? { price: money(form.price, 'price') } : {}), ...(notes ? { notes } : {}),
    // The PC lets only administrators choose stock settings.
    ...(role === 'ADMIN' && form.trackStock ? { trackStock: true } : {}),
  };
}

/** The product as the phone holds it, for the admin's edit form. */
export interface EditableProduct {
  id: string; name: string; model: string; brand: string | null; categoryId?: string | null; barcode: string | null;
  price: string | null; discount: string | null; notes: string | null;
}
export const editForm = (product: EditableProduct): ProductForm => ({
  name: product.name, model: product.model ?? '', brand: product.brand ?? '', categoryId: product.categoryId ?? '', barcode: product.barcode ?? '',
  price: product.price ?? '', discount: product.discount ?? '', notes: product.notes ?? '', trackStock: true,
});
const sameMoney = (a: string, b: string) => a === b || (a !== '' && b !== '' && Number(a) === Number(b));
/** Only what the admin changed, so an unchanged field never overwrites a newer value on the PC. */
export function updateProductPayload(product: EditableProduct, form: ProductForm) {
  const { name, model, barcode } = checked(form);
  const before = editForm(product);
  const changes: Record<string, string | null> = {};
  if (name !== before.name) changes.name = name;
  if (model !== before.model) changes.model = model;
  if (barcode !== before.barcode) changes.barcode = barcode || null;
  if (form.brand.trim() !== before.brand) changes.brand = form.brand.trim() || null;
  if (form.categoryId !== before.categoryId) changes.categoryId = form.categoryId || null;
  if (form.notes.trim() !== before.notes) changes.notes = form.notes.trim() || null;
  for (const field of ['price', 'discount'] as const) {
    const next = form[field].trim() ? money(form[field], field) : '';
    if (!sameMoney(next, before[field])) changes[field] = next || null;
  }
  if (!Object.keys(changes).length) throw new Error('Nothing changed.');
  return { productId: product.id, ...changes };
}

export function pricingPayload(productId: string, costPrice: string, reason: string) {
  const text = reason.trim();
  const cost = money(costPrice, 'cost price');
  if (text.length < 5) throw new Error('Give a reason of at least 5 characters.');
  return { productId, costPrice: cost, reason: text };
}
