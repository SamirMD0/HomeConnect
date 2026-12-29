import React from 'react';
import type { ProductLabelData } from '../types/product.types';
import { NameList } from './NameList';

/** Why Print is off: these labels would come out without a whole barcode. */
export const LabelTooSmall: React.FC<{ labels: ProductLabelData[] }> = ({ labels }) => labels.length ? (
  <div role="alert" className="no-print rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
    <p className="font-semibold">The barcode does not fit on {labels.length === 1 ? 'this label' : `${labels.length} labels`}.</p>
    <p>Choose a taller label, or turn off the price. Printing is off until the barcode fits.</p>
    {labels.length > 1 && <NameList names={labels.map((label) => label.name)} />}
  </div>
) : null;
