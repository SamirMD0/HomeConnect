import { PcReadError } from './pc-read';

/**
 * Funds box figures for the phone (M1). Every number comes from the PC's own
 * treasury routes, read with the role and rules of the user they belong to:
 * - my_cash (per user and branch, user-scoped): the user's custody boxes,
 *   their handovers still waiting, and whether the PC lets them record expenses.
 * - treasury_summary (per branch, admin only): each box balance, the badges'
 *   pending handovers and unclosed days, and the handovers waiting for a decision.
 */
type Read = (path: string) => Promise<any>;
type Box = { id: string; name: string; kind: string; currency: string; ownerUserId: string | null; balance: string;
  reservedAmount: string; spendableBalance: string; notCountedYet: boolean; isActive: boolean; ownerUser?: { fullName: string } | null };
type Voucher = { id: string; number: string; status: string; amount: string; currency: string; businessDate: string; createdAt: string;
  reason: string | null; canDecide?: boolean; fromBoxId: string | null; toBoxId: string | null;
  fromBox: { name: string; kind: string } | null; toBox: { name: string; kind: string } | null; createdBy?: { fullName: string } | null };

const boxFigure = (box: Box) => ({ id: box.id, name: box.name, kind: box.kind, currency: box.currency, isActive: box.isActive,
  balance: box.balance, reservedAmount: box.reservedAmount, spendableBalance: box.spendableBalance, notCountedYet: box.notCountedYet,
  ownerName: box.ownerUser?.fullName ?? null });
const handoverFigure = (voucher: Voucher) => ({ id: voucher.id, number: voucher.number, status: voucher.status, amount: voucher.amount,
  currency: voucher.currency, businessDate: voucher.businessDate, createdAt: voucher.createdAt, reason: voucher.reason,
  fromBoxName: voucher.fromBox?.name ?? null, toBoxName: voucher.toBox?.name ?? null, toBoxId: voucher.toBoxId,
  senderName: voucher.createdBy?.fullName ?? null, canDecide: Boolean(voucher.canDecide) });

/** The PC answers 403 to a role that may not record expenses (an employee). */
async function allowed(read: Read, path: string) {
  try { await read(path); return true; }
  catch (error) { if (error instanceof PcReadError && error.status === 403) return false; throw error; }
}

export async function loadMyCash(userId: string, read: Read) {
  const [boxes, waiting, canRecordExpense] = await Promise.all([
    read('/treasury/boxes') as Promise<Box[]>, read('/treasury/handovers') as Promise<Voucher[]>, allowed(read, '/treasury/expense-categories'),
  ]);
  const custody = boxes.filter(box => box.kind === 'CUSTODY' && box.ownerUserId === userId);
  const mine = new Set(custody.map(box => box.id));
  const fromMe = (voucher: Voucher) => Boolean(voucher.fromBoxId && mine.has(voucher.fromBoxId));
  return { boxes: custody.map(boxFigure), pendingHandovers: waiting.filter(fromMe).map(handoverFigure),
    // Read as this user, so canDecide is theirs: an admin, or a keeper of the receiving box.
    toDecide: waiting.filter(voucher => voucher.canDecide && !fromMe(voucher)).map(handoverFigure),
    canRecordExpense };
}

type Cheque = { id: string; direction: string; number: string; bankName: string; partyName: string; dueDate: string; amount: string; currency: string;
  status: string; customer: { name: string } | null; supplier: { name: string } | null };
const chequeFigure = (cheque: Cheque) => ({ id: cheque.id, direction: cheque.direction, number: cheque.number, bankName: cheque.bankName,
  partyName: cheque.customer?.name ?? cheque.supplier?.name ?? cheque.partyName, dueDate: String(cheque.dueDate).slice(0, 10),
  amount: cheque.amount, currency: cheque.currency, status: cheque.status });

/**
 * The owner's money view per branch (admin only). Cheques due come from the PC
 * register's own DUE_WEEK and OVERDUE views; staff holding cash are the custody
 * boxes the PC's balances report shows above zero.
 */
export async function loadTreasurySummary(read: Read) {
  const [balances, badges, waiting, due, overdue] = await Promise.all([
    read('/treasury/reports/balances') as Promise<{ boxes: Box[]; nativeTotals: Record<string, string> }>,
    read('/treasury/badges') as Promise<{ pendingHandovers: number; unclosedDays: number }>,
    read('/treasury/handovers') as Promise<Voucher[]>,
    read('/treasury/cheques?view=DUE_WEEK') as Promise<Cheque[]>,
    read('/treasury/cheques?view=OVERDUE') as Promise<Cheque[]>,
  ]);
  return { boxes: balances.boxes.map(boxFigure), nativeTotals: balances.nativeTotals, pendingHandovers: badges.pendingHandovers,
    unclosedDays: badges.unclosedDays, waiting: waiting.map(handoverFigure),
    chequesDueWeek: due.map(chequeFigure), chequesOverdue: overdue.map(chequeFigure),
    cashHolders: balances.boxes.filter(box => box.kind === 'CUSTODY' && box.isActive && Number(box.balance) > 0)
      .map(box => ({ boxId: box.id, userName: box.ownerUser?.fullName ?? box.name, currency: box.currency, balance: box.balance })) };
}

/**
 * Today's sales and profit for the owner (admin only): the summary of the PC's
 * management profit and loss for today, as the desktop shows it. Nothing is
 * worked out here or on the phone.
 */
export async function loadOwnerToday(read: Read) {
  const report = await read('/reports/finance/profit-loss?period=today') as { currency: string; costBasis: string;
    summary: { netSales: string; costOfGoods: string; grossProfit: string; expenses: string; netProfit: string; estimatedLineCount?: number } };
  const { netSales, costOfGoods, grossProfit, expenses, netProfit } = report.summary;
  return { currency: report.currency, netSales, costOfGoods, grossProfit, expenses, netProfit,
    estimated: report.costBasis !== 'ACTUAL' };
}

type Shortage = { id: string; amount: string; currency: string; source: string; reason: string; createdAt: string;
  user?: { fullName: string } | null; branch?: { name: string } | null };
/**
 * The admin's approvals inbox figures (M5): what waits on returns (the PC's own
 * count of requests to decide and accountant returns to review) and the staff
 * shortages still open, read-only. The requests and returns themselves are
 * records; handovers waiting are in the treasury summary.
 */
export async function loadApprovals(read: Read) {
  const [returns, shortages] = await Promise.all([
    read('/sales-returns/counts') as Promise<{ pendingRequests: number; awaitingReview: number; total: number }>,
    read('/treasury/shortages') as Promise<Shortage[]>,
  ]);
  return { returns: { pendingRequests: returns.pendingRequests, awaitingReview: returns.awaitingReview, total: returns.total },
    shortages: shortages.map((shortage) => ({ id: shortage.id, userName: shortage.user?.fullName ?? null, branchName: shortage.branch?.name ?? null,
      currency: shortage.currency, amount: shortage.amount, source: shortage.source, reason: shortage.reason, createdAt: shortage.createdAt })) };
}
