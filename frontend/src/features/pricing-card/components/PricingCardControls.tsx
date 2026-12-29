import { Printer } from 'lucide-react';
import { ExportPdfButton } from '../../products/components/ExportPdfButton';
import type { PricingCardTemplate } from '../types/pricing-card.types';

interface PricingCardControlsProps {
  templates: PricingCardTemplate[];
  selectedTemplateId: string;
  /** What is typed in the field; the page keeps it even while it is wrong. */
  copies: string;
  validUntil: string;
  /** Overrides the template's own paper, for a page that always prints on a sheet. */
  paper?: 'A4' | 'LETTER';
  disabled: boolean;
  cardCount: number;
  onTemplateChange: (id: string) => void;
  onCopiesChange: (copies: string) => void;
  onValidUntilChange: (date: string) => void;
  onPrint: () => void;
}

export function PricingCardControls({
  templates, selectedTemplateId, copies, validUntil, disabled, cardCount,
  onTemplateChange, onCopiesChange, onValidUntilChange, onPrint, paper,
}: PricingCardControlsProps) {
  const selected = templates.find(({ id }) => id === selectedTemplateId);
  return (
    <div className="no-print flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
      <Field label="Template">
        <select aria-label="Template" value={selected ? selectedTemplateId : ''} onChange={(event) => onTemplateChange(event.target.value)} className="control block min-w-56">
          {!selected && <option value="">Choose a template</option>}
          {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
      </Field>
      <Field label="Copies">
        <input aria-label="Copies" type="number" min="1" max={MAX_CARD_COPIES} value={copies} aria-invalid={!validCopies(copies)} onChange={(event) => onCopiesChange(event.target.value)} className="control block w-24" />
        {!validCopies(copies) && <span role="alert" className="block font-semibold text-red-700">Enter a whole number from 1 to {MAX_CARD_COPIES}</span>}
      </Field>
      <Field label="Valid until">
        <input aria-label="Valid until" type="date" required value={validUntil} aria-invalid={!validUntil} onChange={(event) => onValidUntilChange(event.target.value)} className="control block" />
        {!validUntil && <span role="alert" className="block font-semibold text-red-700">Choose a date</span>}
      </Field>
      <ExportPdfButton englishOnly disabled={disabled} paper={paper ?? selected?.paperSize ?? 'A4'} labelCount={cardCount} />
      <button type="button" disabled={disabled} onClick={onPrint} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
        <Printer className="h-4 w-4" /> Print pricing card
      </button>
    </div>
  );
}

export const MAX_CARD_COPIES = 100;
export const validCopies = (raw: string) => /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= MAX_CARD_COPIES;

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="text-xs font-medium text-slate-600">{label}{children}</label>
);
