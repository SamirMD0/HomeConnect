/** Display identity only. Search, labels and persisted identifiers keep their own rules. */
export function displayModel(product?: { model?: string | null; sku?: string | null } | null) {
  return product?.model?.trim() || product?.sku?.trim() || '—';
}
