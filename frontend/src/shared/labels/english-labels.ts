import { businessLabels, englishLabel } from './business-labels';
import { productLabels } from '../../features/products/utils/product-labels';

/** Maps every string in a label table to its English half; the shared tables stay bilingual. */
function englishOnly<T>(value: T): T {
  if (typeof value === 'string') return englishLabel(value) as T;
  if (Array.isArray(value)) return value.map(englishOnly) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, englishOnly(item)])) as T;
  }
  return value;
}

/** For screens shown in English only (Products, product form and drawer, Inventory). */
export const businessLabelsEn = englishOnly(businessLabels);
export const productLabelsEn = englishOnly(productLabels);
