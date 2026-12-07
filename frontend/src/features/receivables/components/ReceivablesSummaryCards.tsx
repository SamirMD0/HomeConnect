import React from 'react';
import { AlertTriangle, Banknote, CalendarClock, WalletCards } from 'lucide-react';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { ReceivablesSummary } from '../types/receivables.types';

interface ReceivablesSummaryCardsProps {
  summary: ReceivablesSummary;
  /** Fully paid customers, kept out of the owing count. */
  paidCount?: number;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** "2026-12" → "December 2026"; "this month" when an older server sends none. */
export function monthLabel(month: string | undefined): string {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return 'this month';
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, monthNumber - 1, 1))
  );
}

/** Share of the total, rounded; "<1%" rather than a misleading 0% for small non-zero parts. */
function share(part: string, total: string): string {
  const whole = Number(total);
  const value = Number(part);
  if (!(whole > 0) || !(value > 0)) return '0%';
  const percent = Math.round((value / whole) * 100);
  return percent === 0 ? '<1%' : `${percent}%`;
}

/**
 * The four figures a manager reads first: what is owed, what came in this
 * month, what is expected soon, and what is hardest to collect.
 */
export const ReceivablesSummaryCards: React.FC<ReceivablesSummaryCardsProps> = ({ summary: received, paidCount }) => {
  // An older server omits the newer figures; show zeros rather than break the page.
  const summary = { collectedAmount: '0.00', collectedCustomers: 0, dueNext30Amount: '0.00', dueNext30Customers: 0, over90Amount: '0.00', over90Customers: 0, ...received };
  const owing = plural(summary.customersWithBalance, 'customer') + ' owe';
  const cards = [
    {
      label: 'Total Outstanding',
      value: formatMoney(summary.totalOutstanding),
      icon: WalletCards,
      tone: 'text-brand-600',
      caption: paidCount === undefined ? owing : `${owing} · ${paidCount} fully paid`,
    },
    {
      label: `Collected · ${monthLabel(summary.collectedMonth)}`,
      value: formatMoney(summary.collectedAmount),
      icon: Banknote,
      tone: 'text-emerald-600',
      caption: `${plural(summary.collectedCustomers, 'customer')} paid`,
    },
    {
      label: 'Due in next 30 days',
      value: formatMoney(summary.dueNext30Amount),
      icon: CalendarClock,
      tone: 'text-brand-600',
      caption: `${plural(summary.dueNext30Customers, 'customer')} · not late yet`,
    },
    {
      label: 'Over 90 days late',
      value: formatMoney(summary.over90Amount),
      icon: AlertTriangle,
      tone: 'text-red-600',
      caption: `${share(summary.over90Amount, summary.totalOutstanding)} of outstanding · ${plural(summary.over90Customers, 'customer')}`,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-500">{card.label}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{card.value}</p>
              <p className="mt-1 text-xs text-slate-500">{card.caption}</p>
            </div>
            <card.icon className={`h-5 w-5 shrink-0 ${card.tone}`} aria-hidden="true" />
          </div>
        </div>
      ))}
    </div>
  );
};
