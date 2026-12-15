/**
 * Funds box (M1) on the phone, as plain data so it can be tested.
 * Every balance is the PC's own figure, shown as sent: nothing is added up,
 * compared or decided here. The PC checks each action with the user's real role.
 */
export type Currency = 'USD' | 'LBP';
export const CURRENCIES: Currency[] = ['USD', 'LBP'];

/** A box from the PC's balances (my_cash or treasury_summary figure). */
export interface BoxFigure {
  id: string; name: string; kind: string; currency: Currency; isActive: boolean;
  balance: string; reservedAmount: string; spendableBalance: string; notCountedYet: boolean; ownerName: string | null;
}
export interface HandoverFigure {
  id: string; number: string; status: string; amount: string; currency: Currency; businessDate: string; createdAt: string;
  reason: string | null; fromBoxName: string | null; toBoxName: string | null; toBoxId: string | null; senderName: string | null; canDecide: boolean;
}
export interface Figure<T> { response: T; updatedAt: string; businessDate?: string }
export interface MyCash {
  boxes: BoxFigure[]; pendingHandovers: HandoverFigure[]; canRecordExpense: boolean;
  /** Others' handovers this user may decide (a keeper of the receiving box). Absent from an older PC. */
  toDecide?: HandoverFigure[];
}
export interface TreasurySummary {
  boxes: BoxFigure[]; nativeTotals: Record<string, string>; pendingHandovers: number; unclosedDays: number; waiting: HandoverFigure[];
}
/** treasury_box record: picker facts only, never a balance. */
export interface TreasuryBox {
  id: string; branchId: string; name: string; currency: Currency; kind: string; ownerUserId: string | null; isActive: boolean;
  keepers: { userId: string; name: string }[];
}
export interface ExpenseCategory { id: string; nameEn: string; nameAr: string; kind: string; isActive: boolean }
export interface Voucher {
  id: string; branchId: string; number: string; type: string; status: string; sourceType: string; businessDate: string;
  amount: string; currency: Currency; reason: string | null; rejectReason: string | null; createdAt: string;
  fromBox: { name: string; kind: string } | null; toBox: { name: string; kind: string } | null;
  confirmedAt: string | null; rejectedAt: string | null;
}

/** My custody cash per currency, USD first, straight from the PC's figure. */
export function cashHeld(figure: MyCash | null | undefined) {
  return CURRENCIES.map((currency) => {
    const box = figure?.boxes.find((item) => item.currency === currency);
    return { currency, box: box ?? null, balance: box?.balance ?? null };
  });
}

/** The phone keeps 30 days of the user's own vouchers, newest first. */
export const VOUCHER_DAYS = 30;
export function recentVouchers(vouchers: Voucher[], now = new Date()) {
  const cutoff = now.getTime() - VOUCHER_DAYS * 86400000;
  return vouchers
    .filter((voucher) => Date.parse(voucher.createdAt) >= cutoff)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export type StatusTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';
/** A handover is pending until the receiving box confirms or rejects it. */
export function voucherStatus(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case 'PENDING': return { label: 'Pending', tone: 'warning' };
    case 'POSTED': return { label: 'Confirmed', tone: 'success' };
    case 'REJECTED': return { label: 'Rejected', tone: 'danger' };
    case 'REVERSED': return { label: 'Reversed', tone: 'neutral' };
    default: return { label: status, tone: 'neutral' };
  }
}

const SOURCE_LABELS: Record<string, string> = {
  BOX_TRANSFER: 'Handover', EXPENSE: 'Expense', CUSTOMER_PAYMENT: 'Collection', SUPPLIER_PAYMENT: 'Supplier payment',
  CUSTOMER_REFUND: 'Refund', BOX_OPENING: 'Opening count', BOX_ADJUSTMENT: 'Adjustment', DAILY_CLOSE: 'Daily close',
};
export const voucherTitle = (voucher: Pick<Voucher, 'sourceType' | 'type'>) =>
  SOURCE_LABELS[voucher.sourceType] ?? voucher.type.charAt(0) + voucher.type.slice(1).toLowerCase();

/** Where a handover can go: the PC accepts custody only into an open branch cash box of the same currency. */
export function receivingBoxes(boxes: TreasuryBox[], branchId: string, currency: Currency) {
  return boxes
    .filter((box) => box.branchId === branchId && box.currency === currency && box.isActive && box.kind === 'BRANCH_CASH')
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** My own custody box of a currency in the branch (the PC creates one per user, branch and currency). */
export const myCustodyBox = (boxes: TreasuryBox[], branchId: string, userId: string, currency: Currency) =>
  boxes.find((box) => box.branchId === branchId && box.kind === 'CUSTODY' && box.ownerUserId === userId && box.currency === currency && box.isActive) ?? null;

/** Exact amounts as typed, the PC's money format: digits, at most 2 decimals. */
const MONEY = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
export function cleanAmount(value: string) {
  const text = value.trim().replace(/,/g, '');
  if (!text) return null;
  if (!MONEY.test(text) || /^0+(?:\.0+)?$/.test(text)) throw new Error('Enter an amount above zero, with at most 2 decimals.');
  return text;
}

export interface HandoverForm { amounts: Partial<Record<Currency, string>>; toBoxIds: Partial<Record<Currency, string>>; note: string }
export interface HandoverPayload { fromBoxId: string; toBoxId: string; amount: string; reason?: string }
/** One handover action per currency (a box holds one currency). */
export function buildHandoverPayloads(form: HandoverForm, context: { boxes: TreasuryBox[]; branchId: string; userId: string }) {
  const payloads: { currency: Currency; payload: HandoverPayload }[] = [];
  for (const currency of CURRENCIES) {
    const amount = cleanAmount(form.amounts[currency] ?? '');
    if (!amount) continue;
    const from = myCustodyBox(context.boxes, context.branchId, context.userId, currency);
    if (!from) throw new Error(`You have no ${currency} cash box in this branch yet.`);
    const toBoxId = form.toBoxIds[currency];
    const to = receivingBoxes(context.boxes, context.branchId, currency).find((box) => box.id === toBoxId);
    if (!to) throw new Error(`Choose the box that receives the ${currency}.`);
    const note = form.note.trim();
    payloads.push({ currency, payload: { fromBoxId: from.id, toBoxId: to.id, amount, ...(note ? { reason: note } : {}) } });
  }
  if (!payloads.length) throw new Error('Enter an amount to hand over.');
  return payloads;
}

export interface ExpenseForm { categoryId: string; amount: string; currency: Currency; note: string; payee: string }
export interface ExpensePayload { categoryId: string; boxId: string; amount: string; currency: Currency; note: string; payee?: string }
/** Paid from my own custody box of that currency. */
export function buildExpensePayload(form: ExpenseForm, context: { boxes: TreasuryBox[]; categories: ExpenseCategory[]; branchId: string; userId: string }): ExpensePayload {
  if (!expenseCategories(context.categories).some((category) => category.id === form.categoryId)) throw new Error('Choose a category.');
  const amount = cleanAmount(form.amount);
  if (!amount) throw new Error('Enter the amount.');
  const box = myCustodyBox(context.boxes, context.branchId, context.userId, form.currency);
  if (!box) throw new Error(`You have no ${form.currency} cash box in this branch yet.`);
  const note = form.note.trim();
  if (!note) throw new Error('Add a note.');
  const payee = form.payee.trim();
  return { categoryId: form.categoryId, boxId: box.id, amount, currency: form.currency, note, ...(payee ? { payee } : {}) };
}
/** Ordinary, active expense categories only: owner money stays on the PC. */
export const expenseCategories = (categories: ExpenseCategory[]) =>
  categories.filter((category) => category.isActive && category.kind === 'EXPENSE').sort((a, b) => a.nameEn.localeCompare(b.nameEn));

/** The receipt photo follows its expense, naming the expense's action id. */
export const expensePhotoPayload = (expenseActionId: string) => ({ expenseActionId });
export const confirmPayload = (voucherId: string) => ({ voucherId });
export function rejectPayload(voucherId: string, reason: string) {
  const text = reason.trim();
  if (!text) throw new Error('Say why you reject it.');
  return { voucherId, reason: text };
}

/** The relay accepts one photo of at most 2 MB per action. */
export const PHOTO_LIMIT_BYTES = 2 * 1024 * 1024;

/**
 * One submission key per form content. An identical retry reuses it, so the outbox
 * returns what it already holds; edited content gets a new key and new rows.
 */
export interface Submission { key: string; fingerprint: string }
export function nextSubmission(previous: Submission | null, content: unknown, newKey: () => string): Submission {
  const fingerprint = JSON.stringify(content);
  return previous?.fingerprint === fingerprint ? previous : { key: newKey(), fingerprint };
}

/**
 * Handovers waiting for this phone's user: an admin's branch summary, plus those
 * the PC says this user may decide (a keeper of the receiving box). The PC still checks.
 */
export function handoversToDecide(myCash: Figure<MyCash> | null | undefined, summary: Figure<TreasurySummary> | null | undefined) {
  const byId = new Map<string, HandoverFigure>();
  for (const handover of [...(summary?.response.waiting ?? []), ...(myCash?.response.toDecide ?? [])]) byId.set(handover.id, handover);
  const list = [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const updatedAt = summary?.updatedAt ?? myCash?.updatedAt;
  return { list, updatedAt, known: Boolean(summary || myCash) };
}
