/**
 * What a product is called on the phone: its model number, because that is what
 * staff read on the box and the shelf card. The internal SKU (HC-000996) is a
 * fallback for products without a usable model, and stays visible in the
 * product's Info section only.
 */
const PLACEHOLDERS = new Set(['-', '--', '—', '–', 'n/a', 'na', 'none', 'null', 'undefined', '?', '.']);

export function productCode(product: { model?: string | null; sku?: string | null }): string {
  const model = typeof product.model === 'string' ? product.model.trim() : '';
  if (model && !PLACEHOLDERS.has(model.toLowerCase())) return model;
  return typeof product.sku === 'string' ? product.sku.trim() : '';
}
