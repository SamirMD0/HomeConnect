/**
 * Cheques (M2) on the phone, as plain data so it can be tested.
 * Every amount, status and due list is the PC's own; the phone only sorts,
 * filters by due date for display, and shapes the actions the worker accepts.
 * The PC checks every rule again (duplicates, dates, admin-only decisions).
 */
import type { BoxFigure, Currency, Figure, TreasuryBox, TreasurySummary } from '../funds/funds-model';
import { cleanAmount } from '../funds/funds-model';

export type ChequeStatus = 'ON_HAND' | 'DEPOSITED' | 'CLEARED' | 'BOUNCED' | 'RETURNED_TO_CUSTOMER' | 'ISSUED' | 'CANCELLED';
/** `cheque` record from the PC (administrators' phones only). */
export interface ChequeRecord {
  id: string; branchId: string; branchName: string; direction: 'IN' | 'OUT'; number: string; bankName: string; partyName: string;
  issueDate: string; dueDate: string; amount: string; currency: Currency; status: ChequeStatus;
  customer: { id: string; name: string } | null; supplier: { id: string; name: string } | null;
  paymentId: string | null; bankBoxId: string | null; photos: { front: boolean; back: boolean };
  createdByName: string; createdAt: string; lastChange: { status: ChequeStatus; businessDate: string; reason: string | null } | null;
}
/** A cheque in the owner figure (the PC register's DUE_WEEK / OVERDUE views). */
export interface DueCheque { id: string; direction: 'IN' | 'OUT'; number: string; bankName: string; partyName: string; dueDate: string; amount: string; currency: Currency; status: ChequeStatus }
export interface CashHolder { boxId: string; userName: string; currency: Currency; balance: string }
/** treasury_summary with the M2 owner fields (absent from an M1 PC). */
export interface OwnerSummary extends TreasurySummary { chequesDueWeek?: DueCheque[]; chequesOverdue?: DueCheque[]; cashHolders?: CashHolder[] }
/** owner_today figure: today's sales and profit from the PC's management P&L (admin only). */
export interface OwnerToday { currency: 'USD'; netSales: string; costOfGoods: string; grossProfit: string; expenses: string; netProfit: string; estimated: boolean }
export type OwnerData = { summary: Figure<OwnerSummary> | null; today: Figure<OwnerToday> | null };

const STATUS: Record<ChequeStatus, { label: string; tone: 'neutral' | 'brand' | 'success' | 'warning' | 'danger' }> = {
  ON_HAND: { label: 'On hand', tone: 'brand' }, DEPOSITED: { label: 'Deposited', tone: 'warning' }, CLEARED: { label: 'Cleared', tone: 'success' },
  BOUNCED: { label: 'Bounced', tone: 'danger' }, RETURNED_TO_CUSTOMER: { label: 'Returned', tone: 'neutral' },
  ISSUED: { label: 'Written', tone: 'brand' }, CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};
export const chequeStatus = (status: ChequeStatus) => STATUS[status] ?? { label: status, tone: 'neutral' as const };
const OPEN: ChequeStatus[] = ['ON_HAND', 'DEPOSITED', 'ISSUED'];
export const isOpen = (cheque: Pick<ChequeRecord, 'status'>) => OPEN.includes(cheque.status);

/** Calendar maths on YYYY-MM-DD business dates (UTC, no time zone drift). */
export function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type DueFilter = 'overdue' | 'week' | 'later' | 'all';
/**
 * The wallet's due-date filters, the same windows as the PC register:
 * overdue = open and due before today; this week = open and due within 7 days;
 * later = open and due after that; all = every cheque the phone holds.
 */
export function filterCheques(cheques: ChequeRecord[], filter: DueFilter, today: string) {
  const weekEnd = addDays(today, 7);
  const keep = (cheque: ChequeRecord) => {
    if (filter === 'all') return true;
    if (!isOpen(cheque)) return false;
    if (filter === 'overdue') return cheque.dueDate < today;
    if (filter === 'week') return cheque.dueDate >= today && cheque.dueDate <= weekEnd;
    return cheque.dueDate > weekEnd;
  };
  return cheques.filter(keep).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number));
}
export function dueCounts(cheques: ChequeRecord[], today: string) {
  return { overdue: filterCheques(cheques, 'overdue', today).length, week: filterCheques(cheques, 'week', today).length,
    later: filterCheques(cheques, 'later', today).length, all: cheques.length };
}

export type ChequeDecision = 'deposit' | 'clear' | 'bounce';
/** The decisions the PC allows for a received cheque's status (written cheques stay on the PC in M2). */
export function chequeDecisions(cheque: Pick<ChequeRecord, 'direction' | 'status'>): ChequeDecision[] {
  if (cheque.direction !== 'IN') return [];
  if (cheque.status === 'ON_HAND') return ['deposit', 'bounce'];
  if (cheque.status === 'DEPOSITED') return ['clear', 'bounce'];
  return [];
}
/** Where a cheque can be deposited: an active bank box of its branch and currency. */
export const depositBoxes = (boxes: TreasuryBox[], cheque: Pick<ChequeRecord, 'branchId' | 'currency'>) =>
  boxes.filter((box) => box.branchId === cheque.branchId && box.currency === cheque.currency && box.kind === 'BANK' && box.isActive)
    .sort((a, b) => a.name.localeCompare(b.name));

export function chequeDecisionPayload(decision: ChequeDecision, chequeId: string, input: { bankBoxId?: string; reason?: string }) {
  if (decision === 'deposit') {
    if (!input.bankBoxId) throw new Error('Choose the bank box for this deposit.');
    return { type: 'cheque.deposit' as const, payload: { chequeId, bankBoxId: input.bankBoxId } };
  }
  if (decision === 'clear') return { type: 'cheque.clear' as const, payload: { chequeId } };
  const reason = input.reason?.trim();
  return { type: 'cheque.bounce' as const, payload: { chequeId, ...(reason ? { reason } : {}) } };
}

/** What a customer's cheque goes against: one open debt or plan, or kept as a deposit, for one invoice or none. */
export type ChequeTarget = { target: 'DEBT' | 'INSTALLMENT_PLAN'; targetId: string } | { target: 'ADVANCE'; salesOrderId?: string };
/** The debt, plan or deposit another screen passed along to "Take a cheque", if any. For a deposit the id is its invoice. */
export function chequeTargetParam(targetType: string | undefined, targetId: string | undefined): ChequeTarget | null {
  if (targetType === 'ADVANCE') return { target: 'ADVANCE', ...(targetId ? { salesOrderId: targetId } : {}) };
  if (!targetId || (targetType !== 'DEBT' && targetType !== 'INSTALLMENT_PLAN')) return null;
  return { target: targetType, targetId };
}
export interface TakeChequeForm {
  bankName: string; number: string; dueDate: string; amount: string; currency: Currency;
  /** The drawer as written on the cheque; the customer's name when left empty. */
  drawer: string; target: ChequeTarget | null; note: string;
  /** The ticked box: this number and bank may repeat. */
  allowDuplicate?: boolean;
}
export interface ChequeReceivePayload {
  target: 'DEBT' | 'INSTALLMENT_PLAN' | 'ADVANCE'; targetId?: string; salesOrderId?: string; customerId: string; amount: string; currency: Currency;
  cheque: { number: string; bankName: string; partyName: string; issueDate: string; dueDate: string; allowDuplicate?: true }; note?: string;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The cheque.receive payload. The cheque's issue date is the day it was taken,
 * or its due date if that is earlier (the PC refuses a due date before the issue date).
 */
export function buildChequeReceivePayload(form: TakeChequeForm, context: { customerId: string; customerName: string; today: string }): ChequeReceivePayload {
  if (!form.target) throw new Error('Choose what the cheque pays, or keep it as a deposit.');
  const bankName = form.bankName.trim(), number = form.number.trim();
  if (!bankName) throw new Error('Enter the bank.');
  if (!number) throw new Error('Enter the cheque number.');
  if (!DAY.test(form.dueDate)) throw new Error('Choose the due date.');
  const amount = cleanAmount(form.amount);
  if (!amount) throw new Error('Enter the amount.');
  const partyName = form.drawer.trim() || context.customerName.trim();
  if (!partyName) throw new Error('Enter who wrote the cheque.');
  if (bankName.length > 160 || number.length > 100 || partyName.length > 160) throw new Error('The bank, number or drawer is too long.');
  const issueDate = form.dueDate < context.today ? form.dueDate : context.today;
  const note = form.note.trim();
  return { ...(form.target.target === 'ADVANCE' ? { target: 'ADVANCE' as const, ...(form.target.salesOrderId ? { salesOrderId: form.target.salesOrderId } : {}) } : { target: form.target.target, targetId: form.target.targetId }),
    customerId: context.customerId, amount, currency: form.currency,
    cheque: { number, bankName, partyName, issueDate, dueDate: form.dueDate, ...(form.allowDuplicate ? { allowDuplicate: true as const } : {}) }, ...(note ? { note } : {}) };
}
export type ChequeSide = 'front' | 'back';
/** Each photo follows its cheque, naming the cheque.receive action id. */
export const chequePhotoPayload = (chequeActionId: string, side: ChequeSide) => ({ chequeActionId, side });

/** The owner's boxes, grouped by kind for display. Balances are the PC's. */
export function boxesByKind(boxes: BoxFigure[]) {
  const order = ['BRANCH_CASH', 'BANK', 'CHEQUE_WALLET', 'CUSTODY'];
  return [...boxes].filter((box) => box.isActive).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}
