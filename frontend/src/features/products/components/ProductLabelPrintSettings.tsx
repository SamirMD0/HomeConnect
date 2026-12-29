import React from 'react';
import { LABEL_PRESETS, LabelPresetName, matchLabelPreset, ProductLabelDimensions, saveProductLabelDimensions } from '../utils/product-label-settings';
import { LabelPresetSelect } from './LabelPresetSelect';
import { LABEL_SIZE, LabelNumberField } from './LabelNumberField';

export const ProductLabelPrintSettings: React.FC<{
  dimensions: ProductLabelDimensions;
  onChange: (value: ProductLabelDimensions) => void;
  showPrice: boolean;
  onShowPriceChange: (value: boolean) => void;
  showCode: boolean;
  onShowCodeChange: (value: boolean) => void;
}> = ({ dimensions, onChange, showPrice, onShowPriceChange, showCode, onShowCodeChange }) => {
  const change = (field: keyof ProductLabelDimensions, raw: string) => {
    const value = Number(raw); if (!Number.isFinite(value)) return;
    const next = { ...dimensions, [field]: value }; onChange(next); saveProductLabelDimensions(next);
  };
  const setAutoFit = (autoFit: boolean) => { const next = { ...dimensions, autoFit }; onChange(next); saveProductLabelDimensions(next); };
  const applyPreset = (key: LabelPresetName) => { const { widthMm, heightMm, showPrice: presetShowsPrice } = LABEL_PRESETS[key]; const next = { widthMm, heightMm, autoFit: false }; onChange(next); saveProductLabelDimensions(next); onShowPriceChange(presetShowsPrice); };
  const preset = dimensions.autoFit ? 'CUSTOM' : matchLabelPreset(dimensions.widthMm, dimensions.heightMm, showPrice);
  const pageSize = dimensions.autoFit ? 'auto' : `${dimensions.widthMm}mm ${dimensions.heightMm}mm`;
  return <><style>{`@media print { @page { size: ${pageSize}; margin: 0; } }`}</style><div className="no-print flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3"><LabelPresetSelect value={preset} onSelect={applyPreset} /><label className="flex h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={!dimensions.autoFit} onChange={(event) => setAutoFit(!event.target.checked)} />Manual label size</label>{!dimensions.autoFit && <><LabelNumberField label="Width mm" value={dimensions.widthMm} min={LABEL_SIZE.min} max={LABEL_SIZE.max} rememberedMax={LABEL_SIZE.remembered} onChange={(value) => change('widthMm', value)} /><LabelNumberField label="Height mm" value={dimensions.heightMm} min={LABEL_SIZE.min} max={LABEL_SIZE.max} rememberedMax={LABEL_SIZE.remembered} onChange={(value) => change('heightMm', value)} /></>}<label className="flex h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={showPrice} onChange={(event) => onShowPriceChange(event.target.checked)} />Show selling price</label><label className="flex h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={showCode} onChange={(event) => onShowCodeChange(event.target.checked)} />Price code in SKU</label><p className="basis-full text-xs text-slate-500">Auto fit expands the label for its content. Use manual size only when matching fixed sticker stock.</p></div></>;
};
