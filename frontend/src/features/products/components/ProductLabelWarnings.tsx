import React from 'react';
import { ProductLabelWarning } from '../types/product.types';
import { NameList } from './NameList';

export const ProductLabelWarnings: React.FC<{ warnings: ProductLabelWarning[]; englishOnly?: boolean }> = ({ warnings, englishOnly = false }) => {
  if (!warnings.length) return null;

  const archived = warnings.filter((warning) => warning.code === 'ARCHIVED_EXCLUDED');
  const missing = warnings.filter((warning) => warning.code === 'NOT_FOUND');
  const noPricing = warnings.filter((warning) => warning.code === 'NO_PRICING');
  const noManufacturerBarcode = warnings.filter((warning) => warning.code === 'MANUFACTURER_BARCODE_MISSING');
  const automaticFallback = warnings.filter((warning) => warning.code === 'FALLBACK_TO_SKU');
  const secretNotSet = warnings.some((warning) => warning.code === 'SECRET_PRESET_NOT_SET');
  const secretAbovePublic = warnings.filter((warning) => warning.code === 'SECRET_ABOVE_PUBLIC');
  const secretEqualsPublic = warnings.filter((warning) => warning.code === 'SECRET_EQUALS_PUBLIC');
  const secretBelowCost = warnings.filter((warning) => warning.code === 'SECRET_BELOW_COST');
  const secretNoCost = warnings.filter((warning) => warning.code === 'SECRET_NO_COST');
  const secretEncodingMissing = warnings.filter((warning) => warning.code === 'SECRET_ENCODING_NOT_SET');
  const secretEncodingFailed = warnings.filter((warning) => warning.code === 'SECRET_ENCODING_FAILED');
  const unsafeDiscountStages = warnings.filter((warning) => warning.code === 'SECRET_DISCOUNT_STAGES_UNSAFE');
  const secretFailed = warnings.filter((warning) => warning.code === 'SECRET_PRICE_FAILED');

  // Several products are counted; their names are one click away.
  const messages: { text: string; about?: ProductLabelWarning[] }[] = [];
  if (archived.length) messages.push({ text: `${archived.length} archived product${plural(archived.length)} excluded${archived.length === 1 ? `: ${names(archived)}` : ''} / تم استبعاد المنتجات المؤرشفة.`, about: archived });
  if (missing.length) messages.push({ text: `${missing.length} selected product${plural(missing.length)} no longer available / بعض المنتجات المحددة لم تعد متاحة.` });
  if (noPricing.length) messages.push({ text: `No cost-based pricing for ${names(noPricing)} — the staff price code is blank, and the price too unless a manual price is set / لا يوجد تسعير من التكلفة، لذلك رمز السعر فارغ، والسعر أيضاً ما لم يُحدَّد سعر يدوي.`, about: noPricing });
  if (noManufacturerBarcode.length) messages.push({ text: `No manufacturer barcode for ${names(noManufacturerBarcode)} — the SKU was encoded instead / لا يوجد باركود للشركة، فتم استخدام رمز المنتج.`, about: noManufacturerBarcode });
  if (secretNotSet) messages.push({ text: 'No hidden pricing preset is selected — staff code left blank / لم يتم تحديد صيغة السعر الداخلي، لذلك الرمز فارغ.' });
  if (secretAbovePublic.length) messages.push({ text: `Secret price is above the selling price for ${names(secretAbovePublic)} — staff code left blank / السعر السري أعلى من سعر البيع، لذلك الرمز فارغ.`, about: secretAbovePublic });
  if (secretEqualsPublic.length) messages.push({ text: `Hidden price equals the selling price for ${names(secretEqualsPublic)} — staff code left blank because it is not useful / السعر الداخلي يساوي سعر البيع، لذلك الرمز فارغ.`, about: secretEqualsPublic });
  if (secretBelowCost.length) messages.push({ text: `Hidden price is below cost for ${names(secretBelowCost)} — staff code left blank / السعر الداخلي أقل من التكلفة، لذلك الرمز فارغ.`, about: secretBelowCost });
  if (secretNoCost.length) messages.push({ text: `No cost is recorded for ${names(secretNoCost)} — staff code left blank / لا توجد تكلفة، لذلك الرمز فارغ.`, about: secretNoCost });
  if (secretEncodingMissing.length) messages.push({ text: `No encoding preset is selected for ${names(secretEncodingMissing)} — staff code left blank / لم يتم تحديد صيغة الترميز.`, about: secretEncodingMissing });
  if (secretEncodingFailed.length) messages.push({ text: `The encoding rule is invalid for ${names(secretEncodingFailed)} — staff code left blank / قاعدة الترميز غير صالحة.`, about: secretEncodingFailed });
  if (unsafeDiscountStages.length) messages.push({ text: `The manual discount steps exceed the safe maximum for ${names(unsafeDiscountStages)} — staff code left blank / خطوات الخصم اليدوية تتجاوز الحد الآمن، لذلك الرمز فارغ.`, about: unsafeDiscountStages });
  if (secretFailed.length) messages.push({ text: `Secret price could not be calculated for ${names(secretFailed)} — staff code left blank / تعذر حساب السعر السري، لذلك الرمز فارغ.`, about: secretFailed });
  if (automaticFallback.length) messages.push({ text: `No barcode saved for ${names(automaticFallback)} — the SKU will print instead / لا يوجد باركود محفوظ، فسيتم طباعة رمز المنتج.`, about: automaticFallback });

  return (
    <div role="status" className="no-print rounded-lg border border-amber-200 bg-amber-50 p-3">
      <ul className="space-y-1 text-sm text-amber-900">
        {messages.map(({ text, about }) => (
          <li key={text} dir="auto">
            {englishOnly ? english(text).replace(/\.?$/, '.') : text}
            {about && about.length > 1 && <NameList names={about.map(nameOf)} title={englishOnly ? 'Show names' : 'Show names / عرض الأسماء'} />}
          </li>
        ))}
      </ul>
    </div>
  );
};

/** The Arabic follows the last slash; a product name may hold one of its own. */
const english = (text: string) => text.slice(0, text.lastIndexOf(' / '));
const plural = (count: number) => (count === 1 ? '' : 's');
const nameOf = (warning: ProductLabelWarning) => warning.name ?? warning.productId;
const names = (warnings: ProductLabelWarning[]) => warnings.length === 1 ? nameOf(warnings[0]!) : `${warnings.length} products`;
