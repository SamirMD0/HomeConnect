import React from 'react';
import { KeyRound } from 'lucide-react';
import { LabelSecretConfiguration, LabelSecretEncodingMode } from '../../pricing/types/pricing.types';
import { ProductLabelData } from '../types/product.types';
import { parseManualDiscountStages } from '../utils/discount-stages';

const MODE_NAMES: Record<LabelSecretEncodingMode, string> = {
  STAGED_DISCOUNT: 'Discount steps', PRICE: 'Price', DISCOUNT_PERCENTAGE: 'Discount percent',
  OFFSET_PRICE: 'Price with offset', DIGIT_MAP_PRICE: 'Price as letters',
};

export const LabelSecretPrintControls: React.FC<{
  config:LabelSecretConfiguration;
  pricingPresetId:string;
  encodingPresetId:string;
  manualStages:string;
  manualStagesEnabled:boolean;
  onPricingPresetChange:(value:string)=>void;
  onEncodingPresetChange:(value:string)=>void;
  onManualStagesChange:(value:string)=>void;
  onManualStagesEnabledChange:(value:boolean)=>void;
  onApply:()=>void;
  pending:boolean;
  preview?:ProductLabelData;
  englishOnly?:boolean;
}> = ({ config, pricingPresetId, encodingPresetId, manualStages, manualStagesEnabled, onPricingPresetChange, onEncodingPresetChange, onManualStagesChange, onManualStagesEnabledChange, onApply, pending, preview, englishOnly = false }) => {
  const encoding = config.encodingPresets.find((item) => item.id === encodingPresetId);
  const staged = encoding?.mode === 'STAGED_DISCOUNT';
  const manualStagesValid = !manualStagesEnabled || parseManualDiscountStages(manualStages) !== null;
  return <section className="no-print rounded-lg border border-slate-200 bg-slate-50 p-3">
    <div className="mb-3 flex items-center gap-2"><KeyRound className="h-4 w-4 text-slate-600" /><h3 className="text-sm font-bold">{englishOnly ? 'Staff price code' : 'Staff Price Code / رمز سعر الموظف'}</h3></div>
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(13rem,1fr))]">
      <Field label="Hidden pricing preset"><select value={pricingPresetId} onChange={(event) => onPricingPresetChange(event.target.value)} className="control"><option value="">Select preset</option>{config.allowedPricingPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select></Field>
      <Field label="Encoding"><select value={encodingPresetId} onChange={(event) => onEncodingPresetChange(event.target.value)} className="control"><option value="">Select encoding</option>{config.encodingPresets.filter((item) => item.isActive).map((item) => <option key={item.id} value={item.id}>{item.name} — {MODE_NAMES[item.mode]}</option>)}</select></Field>
      <button type="button" disabled={pending || !pricingPresetId || !encodingPresetId || !manualStagesValid} onClick={onApply} className="self-end rounded-lg border border-brand-600 bg-white px-4 py-2 text-sm font-semibold text-brand-700 disabled:opacity-50">{staged && !manualStagesEnabled ? 'Generate code for this print run' : 'Apply to this print run'}</button>
    </div>
    {staged && <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-slate-600">Automatic mode creates safe percentage steps and new random letters each time.</p>
        <button type="button" onClick={() => onManualStagesEnabledChange(!manualStagesEnabled)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">{manualStagesEnabled ? 'Use automatic generation' : 'Manual set'}</button>
      </div>
      {manualStagesEnabled && <label className="mt-3 block text-xs font-medium text-slate-600">Manual discount steps (%)
        <input value={manualStages} onChange={(event) => onManualStagesChange(event.target.value)} placeholder="7, 2, 1" className="control max-w-sm" />
        <span className="mt-1 block font-normal">Use 1–12 whole-number steps. Their total must not exceed the calculated safe discount.</span>
        {!manualStagesValid && <span className="mt-1 block text-red-600">Enter comma-separated steps from 1 to 99, for example: 7, 2, 1.</span>}
      </label>}
    </div>}
    <div className="mt-3 grid gap-2 border-t border-slate-200 pt-3 text-sm [grid-template-columns:repeat(auto-fit,minmax(13rem,1fr))]">
      <p>Visible price: <strong>{preview?.cashPrice ? `$${preview.cashPrice}` : '—'}</strong></p>
      <p>Internal source price: <strong>{preview?.secretPrice ? `$${preview.secretPrice}` : 'Apply to preview'}</strong></p>
      <p>Preview: <strong className="font-mono">{preview?.staffLabelCode ?? 'No staff code'}</strong></p>
      {encoding && <p className="col-span-full text-xs text-slate-600">Mode: {MODE_NAMES[encoding.mode]} · Prefix “{encoding.prefix || 'none'}” · Suffix “{encoding.suffix || 'none'}”</p>}
    </div>
  </section>;
};

const Field:React.FC<{label:string;children:React.ReactNode}>=({label,children})=><label className="text-xs font-medium text-slate-600">{label}{children}</label>;
