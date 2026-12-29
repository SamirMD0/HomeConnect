import { useCallback, useState } from 'react';
import type { ProductLabelData } from '../types/product.types';

/** Gathers whether each previewed label holds its whole barcode; nothing may be printed before every one has answered. */
export function useLabelFit(labels: ProductLabelData[]) {
  const [fits, setFits] = useState<Record<string, boolean>>({});
  const report = useCallback((id: string, ok: boolean) => setFits((current) => current[id] === ok ? current : { ...current, [id]: ok }), []);
  const distinct = [...new Map(labels.map((label) => [label.id, label])).values()];
  const tooSmall = distinct.filter((label) => fits[label.id] === false);
  return { report, tooSmall, ready: distinct.every((label) => fits[label.id] === true) };
}
