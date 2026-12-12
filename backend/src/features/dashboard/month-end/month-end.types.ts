export interface MonthEndMovement {
  advanceReceived?: string;
  advancesApplied?: string;
  opening: string;
  newAmount: string;
  collected: string;
  nonReceivableCollected?: string;
  returnCredits?: string;
  adjustments: string;
  closing: string;
  reconciled: boolean;
}

export interface MonthEndData {
  advances: {
    opening: { USD: string; LBP: string }; received: { USD: string; LBP: string }; applied: { USD: string; LBP: string };
    refunded: { USD: string; LBP: string }; reversed: { USD: string; LBP: string }; closing: { USD: string; LBP: string };
    openingUsd: string; closingUsd: string; reconciled: boolean;
  };
  month: string;
  disclosure: {
    en: string;
    ar: string;
  };
  customers: MonthEndMovement & {
    withDebt: number;
    fullyPaid: number;
    overdue: number;
  };
  suppliers: MonthEndMovement & {
    withBalance: number;
  };
  service: {
    opened: number;
    completed: number;
    pending: number;
    cancelled: number;
    netOpen: number;
    averageDaysOpen: number;
  };
}

export interface RangeMonthEndData extends Omit<MonthEndData, 'month'> {
  meta: {
    from: string;
    to: string;
  };
}
