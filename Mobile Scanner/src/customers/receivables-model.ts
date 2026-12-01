/** Receivables list as plain data: standings, aging parts and rows. No money maths. */
import { formatMoney } from '@shared/money-format';
import { overdueTiers, type ReceivablesSummary, receivableTierLabels, receivableTierOrder, type ReceivableItem, type ReceivableTier } from '../api/receivables-api';
import type { KitTone } from '../kit/tone';
import type { Segment } from '../kit/Layout';
import { shortDate, tierTone } from './customer-model';

export type Standing = 'all' | 'overdue' | ReceivableTier;

/** Deep links (`?standing=overdue`, `?standing=LATE`) still open the list filtered. */
export function standingFromParam(value: string | undefined): Standing {
  if (value === 'all' || value === 'overdue') return value;
  return receivableTierOrder.includes(value as ReceivableTier) ? (value as ReceivableTier) : 'all';
}

/** The PC wants one tier= per standing; empty means every standing. */
export const tiersFor = (standing: Standing): ReceivableTier[] =>
  standing === 'all' ? [] : standing === 'overdue' ? overdueTiers : [standing];

/**
 * The aging bar: the PC's customer count per overdue standing, oldest last.
 * The PC sets the standing from days late (≤30, 31–60, 61–90, 90+) and may
 * raise it for payment history, so the labels name days as a guide.
 */
export function agingSegments(counts: Partial<Record<ReceivableTier, number>>): Segment[] {
  const parts: [ReceivableTier, string, KitTone][] = [
    ['WATCH', '≤30 days', 'warning'],
    ['LATE', '31–60', 'danger'],
    ['SEVERE', '61–90', 'danger'],
    ['CRITICAL', '90+', 'danger'],
  ];
  return parts.map(([tier, label, tone]) => ({ key: tier, label, count: counts[tier] ?? 0, tone }));
}

/**
 * Short status line from the PC's own fields, so it fits at 360 dp:
 * late → "29 days · no payment" / "29 days · paid 9 Nov";
 * not late → "Due 5 Dec", else "Paid 9 Nov", else the standing.
 */
export function receivableMeta(item: Pick<ReceivableItem, 'overdueAmount' | 'maxOverdueDays' | 'lastPaymentDate' | 'nextDueDate' | 'tier'>) {
  const paid = item.lastPaymentDate ? `paid ${shortDate(item.lastPaymentDate)}` : 'no payment';
  if (Number(item.overdueAmount) > 0) {
    const days = item.maxOverdueDays > 0 ? `${item.maxOverdueDays} ${item.maxOverdueDays === 1 ? 'day' : 'days'}` : 'Due today';
    return `${days} · ${paid}`;
  }
  if (item.nextDueDate) return `Due ${shortDate(item.nextDueDate)}`;
  if (item.lastPaymentDate) return `Paid ${shortDate(item.lastPaymentDate)}`;
  return receivableTierLabels[item.tier];
}

/** One row: short status line, PC balance, standing pill. */
export function receivableRow(item: ReceivableItem) {
  const late = Number(item.overdueAmount) > 0;
  const tone: KitTone = tierTone[item.tier] ?? 'neutral';
  return {
    meta: receivableMeta(item),
    amount: formatMoney(item.outstanding),
    amountTone: late ? ('danger' as const) : undefined,
    ring: late ? ('danger' as const) : undefined,
    pill: item.tier === 'CURRENT' || item.tier === 'NO_ACTIVITY' ? undefined : { label: receivableTierLabels[item.tier], tone },
  };
}

/**
 * KPI tiles for the whole book: the unfiltered receivables summary, so Owed
 * always matches Home and the hub whatever filter the list below uses.
 */
export function receivableKpis(totals: Pick<ReceivablesSummary, 'totalOutstanding' | 'totalOverdue' | 'customersWithBalance' | 'customersOverdue'>, standing: Standing) {
  return [
    { key: 'owed', label: `Owed · ${totals.customersWithBalance}`, value: formatMoney(totals.totalOutstanding), active: standing === 'all' },
    { key: 'overdue', label: `Overdue · ${totals.customersOverdue}`, value: formatMoney(totals.totalOverdue), tone: 'danger' as const, active: standing === 'overdue' },
  ];
}
