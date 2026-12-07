import React from 'react';
import { ReceivableTier } from '../types/receivables.types';
import { getReceivableTierStyle } from '../utils/receivables-tier';

interface StandingChipProps {
  tier: ReceivableTier;
  reason?: string;
  /** Bills recorded and nothing left: shown as Fully paid instead of the tier. */
  fullyPaid?: boolean;
}

export const StandingChip: React.FC<StandingChipProps> = ({ tier, reason, fullyPaid }) => {
  const style = getReceivableTierStyle(tier);
  if (fullyPaid)
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-600/30">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        Fully paid
      </span>
    );

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset ${style.chipClass}`}
      title={reason}
      aria-label={reason ? `${style.label}. ${reason}` : style.label}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dotClass}`} aria-hidden="true" />
      {style.label}
    </span>
  );
};
