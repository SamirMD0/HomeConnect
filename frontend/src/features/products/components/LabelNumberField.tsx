import React, { useState } from 'react';

/** The sizes the desktop app can print, and the largest one that is remembered for next time. */
export const LABEL_SIZE = { min: 20, max: 210, remembered: 150 };

export const printableSize = (...sizes: number[]) => sizes.every((size) => size >= LABEL_SIZE.min && size <= LABEL_SIZE.max);

/**
 * A millimetre field that says what is wrong as it is typed. It keeps the typed text while the field is in use,
 * so it can be emptied and retyped; the preview follows every number entered.
 */
export const LabelNumberField: React.FC<{
  label: string; value: number; min: number; max: number; rememberedMax?: number; onChange: (value: string) => void;
}> = ({ label, value, min, max, rememberedMax, onChange }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(value);
  const number = Number(shown);
  const error = shown.trim() === '' ? 'Enter a number'
    : number < min || number > max ? `Enter ${min} to ${max}` : '';
  const note = !error && rememberedMax !== undefined && number > rememberedMax ? `Used now; only up to ${rememberedMax} is remembered` : '';
  return (
    <label className="block text-xs font-medium text-slate-600">{label}
      <input
        type="number" min={min} max={max} step="1" value={shown} aria-invalid={Boolean(error)}
        onChange={(event) => { setDraft(event.target.value); if (event.target.value.trim() !== '') onChange(event.target.value); }}
        onBlur={() => { if (draft?.trim() === '') setDraft(null); }}
        className="mt-1 block h-9 w-28 rounded-md border border-slate-300 px-2 text-sm"
      />
      {error && <span role="alert" className="mt-1 block max-w-[9rem] font-semibold text-red-700">{error}</span>}
      {note && <span role="status" className="mt-1 block max-w-[9rem] text-amber-700">{note}</span>}
    </label>
  );
};
