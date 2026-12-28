/**
 * M10 New sale page: the pure pieces (no React). The PC backend recomputes
 * every total and refuses anything wrong; these figures only guide the cashier.
 */
export type SaleMode = 'QUICK' | 'INVOICE';
export type SaleCurrency = 'USD' | 'LBP';
export type StockSource = 'HERE' | 'FROM_BRANCH' | 'TRANSFER' | 'WAITING';
export type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHECK';

/** `quantity` is the branch total. `shopFloor` and `warehouses` say where it is; an older PC sends neither. */
export interface BranchStock { id: string; name: string; code?: string; quantity: number; shopFloor?: number; warehouses?: { id: string; name: string; quantity: number }[] }
export interface SaleLine {
  key: string;
  productId: string | null;
  name: string;
  sku: string | null;
  /** Shown as the product's label; absent in drafts saved before it existed. */
  model?: string | null;
  trackStock: boolean;
  quantity: number;
  unitPrice: string;
  stockSource: StockSource;
  stockBranchId: string | null;
  /** Set once the page has picked the best stock place from the figures. */
  placed?: boolean;
  /** The warehouse the seller chose, in the branch the stock comes from. Absent = the shop floor. */
  warehouseId?: string | null;
}
export interface ChequeDraft { number: string; bankName: string; partyName: string; issueDate: string; dueDate: string;
  /** The ticked box: this number and bank may repeat. */
  allowDuplicate?: boolean }
/** Sent as a note, which a shop PC that is not updated yet also accepts. */
const chequeBody = ({ allowDuplicate, ...cheque }: ChequeDraft) => ({ ...cheque, ...(allowDuplicate ? { duplicateReason: 'Repeat cheque number confirmed' } : {}) });
export interface SalePayment {
  key: string; method: PaymentMethod; currency: SaleCurrency; amount: string; boxId: string; cheque?: ChequeDraft;
  /** A cash payment that follows the sale total (Quick sale). Absent in old drafts = false. Never sent to the server. */
  auto?: boolean;
}

const cents = (value: string | number) => Math.round(Number(String(value).replace(/,/g, '') || 0) * 100);
const fromCents = (value: number, currency: SaleCurrency) => currency === 'LBP' ? String(Math.round(value / 100)) : (value / 100).toFixed(2);

export function lineTotal(line: Pick<SaleLine, 'quantity' | 'unitPrice'>): number {
  return cents(line.unitPrice) * line.quantity;
}

/** Preview total in cents of the sale currency (the shop charges no sales VAT). */
export function saleTotal(lines: Pick<SaleLine, 'quantity' | 'unitPrice'>[], deliveryFee = '0'): number {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0) + cents(deliveryFee);
}

/** A payment counted in the sale currency, the same way the PC does it. */
export function paymentInSaleCurrency(payment: Pick<SalePayment, 'currency' | 'amount'>, saleCurrency: SaleCurrency, lbpRate: number): number {
  const amount = cents(payment.amount);
  if (payment.currency === saleCurrency) return amount;
  if (!lbpRate) return 0;
  return saleCurrency === 'USD' ? Math.round(amount / lbpRate) : Math.round(amount * lbpRate / 100) * 100;
}

export function paidTotal(payments: Pick<SalePayment, 'currency' | 'amount'>[], saleCurrency: SaleCurrency, lbpRate: number): number {
  return payments.reduce((sum, payment) => sum + paymentInSaleCurrency(payment, saleCurrency, lbpRate), 0);
}

/** What is still due, shown in the currency the cashier is about to take. */
export function dueIn(currency: SaleCurrency, remainingSaleCents: number, saleCurrency: SaleCurrency, lbpRate: number): string {
  if (remainingSaleCents <= 0) return currency === 'LBP' ? '0' : '0.00';
  if (currency === saleCurrency) return fromCents(remainingSaleCents, currency);
  if (!lbpRate) return currency === 'LBP' ? '0' : '0.00';
  return currency === 'LBP'
    ? String(Math.ceil(remainingSaleCents * lbpRate / 100))
    : (Math.ceil(remainingSaleCents / lbpRate) / 100).toFixed(2);
}

/** The best stock source for a line: here if enough, else the place with the most, else waiting. */
export function suggestSource(quantity: number, sellingBranchId: string, stock: BranchStock[] | undefined): Pick<SaleLine, 'stockSource' | 'stockBranchId'> {
  if (!stock) return { stockSource: 'HERE', stockBranchId: null };
  const here = stock.find((branch) => branch.id === sellingBranchId)?.quantity ?? 0;
  if (here >= quantity) return { stockSource: 'HERE', stockBranchId: null };
  const elsewhere = stock.filter((branch) => branch.id !== sellingBranchId && branch.quantity >= quantity).sort((left, right) => right.quantity - left.quantity)[0];
  if (elsewhere) return { stockSource: 'FROM_BRANCH', stockBranchId: elsewhere.id };
  return { stockSource: 'WAITING', stockBranchId: null };
}

/** A place of one branch that does not hold what the lines take from it. */
export interface PlaceProblem {
  /** The warehouse; '' is the shop floor. */
  warehouseId: string;
  /** Its name; null for the shop floor, and for a warehouse no longer offered. */
  name: string | null;
  gone: boolean;
  held: number;
  /** Pieces of every line of this product taken from this place. */
  needed: number;
  lines: number;
}

/** The branch a line's goods leave from now; null when they do not leave now. */
export const lineStockBranch = (line: Pick<SaleLine, 'stockSource' | 'stockBranchId'>, sellingBranchId: string | null): string | null =>
  line.stockSource === 'HERE' ? sellingBranchId : line.stockSource === 'FROM_BRANCH' ? line.stockBranchId : null;

/**
 * Lines whose chosen place is short, by line key. Lines of one product from one
 * place are counted together. Only branches with a warehouse are looked at: the
 * others behave as before. Nothing is ever taken from a warehouse unless chosen.
 */
export function placeProblems(lines: SaleLine[], sellingBranchId: string | null, stockFor: (productId: string) => BranchStock[] | undefined): Record<string, PlaceProblem> {
  const groups = new Map<string, { problem: PlaceProblem; keys: string[] }>();
  for (const line of lines) {
    if (!line.productId || !line.trackStock) continue;
    const branchId = lineStockBranch(line, sellingBranchId);
    const branch = stockFor(line.productId)?.find((row) => row.id === branchId);
    if (!branch || (!branch.warehouses?.length && !line.warehouseId)) continue;
    const warehouseId = line.warehouseId ?? '';
    const warehouse = branch.warehouses?.find((row) => row.id === warehouseId);
    const id = `${line.productId}|${branch.id}|${warehouseId}`;
    const group = groups.get(id) ?? {
      problem: {
        warehouseId, name: warehouse?.name ?? null, gone: Boolean(warehouseId) && !warehouse,
        held: warehouseId ? warehouse?.quantity ?? 0 : branch.shopFloor ?? branch.quantity, needed: 0, lines: 0,
      },
      keys: [],
    };
    group.problem.needed += line.quantity;
    group.problem.lines += 1;
    group.keys.push(line.key);
    groups.set(id, group);
  }
  const problems: Record<string, PlaceProblem> = {};
  for (const { problem, keys } of groups.values()) {
    if (problem.gone || problem.needed > problem.held) for (const key of keys) problems[key] = problem;
  }
  return problems;
}

/** A unit price in the sale currency from the product's own price and currency. */
export function priceIn(saleCurrency: SaleCurrency, price: string, priceCurrency: SaleCurrency, lbpRate: number): string {
  const value = cents(price);
  if (priceCurrency === saleCurrency) return fromCents(value, saleCurrency);
  if (!lbpRate) return fromCents(value, saleCurrency);
  return saleCurrency === 'LBP' ? String(Math.round(value * lbpRate / 100)) : (Math.round(value / lbpRate) / 100).toFixed(2);
}

/** Today's USD→LBP rate: the latest one already in effect. */
export function todaysRate(rates: { rate: string; effectiveFrom: string; fromCurrency?: string; toCurrency?: string }[] | undefined, now = new Date()): number {
  const usable = (rates ?? []).filter((rate) => (!rate.fromCurrency || rate.fromCurrency === 'USD') && (!rate.toCurrency || rate.toCurrency === 'LBP') && new Date(rate.effectiveFrom) <= now);
  usable.sort((left, right) => new Date(right.effectiveFrom).getTime() - new Date(left.effectiveFrom).getTime());
  return usable.length ? Number(usable[0]!.rate) : 0;
}

export interface SaleDraft {
  mode: SaleMode;
  currency: SaleCurrency;
  orderDate: string;
  customerId: string | null;
  salesChannel: 'SHOP_DIRECT' | 'SHOP_DELIVERY' | 'PHONE_ORDER';
  deliveryDate: string;
  deliveryFee: string;
  deliveryAddress: string;
  debtDueDate: string;
  notes: string;
  lines: SaleLine[];
  payments: SalePayment[];
  /** Deposits the customer pays with, in the order chosen. Absent in old drafts. */
  deposits?: SaleDeposit[];
  /** An admin agreed to these prices although one is below the minimum. */
  confirmBelowMinimum?: boolean;
}

/** A customer deposit used on the sale; `free` is what is on no invoice yet. How much of it pays is worked out from the total, never kept. */
export interface SaleDeposit { advanceId: string; currency: SaleCurrency; free: string }
/** The server takes no more than this many deposits on one sale. */
export const MAX_SALE_DEPOSITS = 10;

/** The sale total in cents, with the delivery fee only where the sale has one. */
const draftTotal = (draft: SaleDraft) => saleTotal(draft.lines, draft.mode === 'INVOICE' && draft.salesChannel !== 'SHOP_DIRECT' ? draft.deliveryFee : '0');

/** What a deposit is worth in the sale currency, rounded down so the sale never needs more than it holds. */
function depositWorth(deposit: SaleDeposit, saleCurrency: SaleCurrency, lbpRate: number): number {
  const free = cents(deposit.free);
  if (deposit.currency === saleCurrency) return free;
  if (!lbpRate) return 0;
  return saleCurrency === 'USD' ? Math.floor(free / lbpRate) : Math.floor(free * lbpRate / 100) * 100;
}

/** Cents of the sale currency each deposit pays, in order, never above the total. */
export function depositAmounts(draft: SaleDraft, lbpRate: number): { advanceId: string; cents: number }[] {
  let left = draftTotal(draft);
  return (draft.deposits ?? []).map((deposit) => {
    const pays = Math.min(left, depositWorth(deposit, draft.currency, lbpRate));
    left -= pays;
    return { advanceId: deposit.advanceId, cents: pays };
  });
}

export const depositTotal = (draft: SaleDraft, lbpRate: number): number =>
  depositAmounts(draft, lbpRate).reduce((sum, deposit) => sum + deposit.cents, 0);

type UsableDeposit = { id: string; free: string };

/** The chosen deposits with what is left of each now. `usable` is undefined until deposits are loaded. The same sale when nothing changed. */
export function currentDeposits<T extends Pick<SaleDraft, 'deposits'>>(sale: T, usable: UsableDeposit[] | undefined): T {
  const free = (id: string) => usable?.find((row) => row.id === id)?.free;
  if (!sale.deposits?.some((deposit) => (free(deposit.advanceId) ?? deposit.free) !== deposit.free)) return sale;
  return { ...sale, deposits: sale.deposits.map((deposit) => ({ ...deposit, free: free(deposit.advanceId) ?? deposit.free })) };
}

/** An automatic payment has nothing to take when deposits pay the whole sale: it is neither shown nor sent. */
export const isEmptyAuto = (draft: SaleDraft, payment: SalePayment): boolean =>
  Boolean(payment.auto && draft.deposits?.length && cents(payment.amount) === 0);

/** A new automatic cash payment (the box is filled in by the payment row). */
export const autoCashPayment = (key: string, draft: SaleDraft): SalePayment => ({
  key, method: 'CASH', currency: draft.currency, amount: fromCents(draftTotal(draft), draft.currency), boxId: '', auto: true,
});

/**
 * Keeps every `auto` cash payment on what the deposits leave of the total, in the sale currency.
 * Returns the same object when nothing changes, so effects do not loop.
 */
export function followCash<T extends SaleDraft>(draft: T, lbpRate = 0): T {
  if (!draft.payments.some((payment) => payment.auto)) return draft;
  const amount = fromCents(draftTotal(draft) - depositTotal(draft, lbpRate), draft.currency);
  let changed = false;
  const payments = draft.payments.map((payment) => {
    if (!payment.auto) return payment;
    const sameCurrency = payment.currency === draft.currency;
    if (sameCurrency && payment.amount === amount) return payment;
    changed = true;
    return { ...payment, currency: draft.currency, amount, ...(sameCurrency ? {} : { boxId: '' }) };
  });
  return changed ? { ...draft, payments } : draft;
}

/** Turns on Cash for a Quick sale: one automatic payment when there are none yet. */
export function startCash<T extends SaleDraft>(draft: T, key: string, lbpRate = 0): T {
  if (draft.mode !== 'QUICK' || draft.payments.length) return draft;
  return followCash({ ...draft, payments: [autoCashPayment(key, draft)] }, lbpRate);
}

/** Leaving Quick: an automatic payment would silently pay an invoice in full, so it goes. */
export const dropAutoPayments = <T extends SaleDraft>(draft: T): T =>
  draft.payments.some((payment) => payment.auto) ? { ...draft, payments: draft.payments.filter((payment) => !payment.auto) } : draft;

/** Checks the cashier can see before saving. Empty means ready. */
export function saleProblems(draft: SaleDraft, lbpRate: number, canInvoice: boolean): string[] {
  const problems: string[] = [];
  if (!draft.lines.length) problems.push('Add at least one product.');
  if (draft.mode === 'INVOICE' && !canInvoice) problems.push('Only an accountant or an admin makes invoices.');
  if (draft.mode === 'INVOICE' && !draft.customerId) problems.push('Choose the customer for the invoice.');
  const total = saleTotal(draft.lines, draft.salesChannel === 'SHOP_DIRECT' ? '0' : draft.deliveryFee);
  const payments = draft.payments.filter((payment) => !isEmptyAuto(draft, payment));
  const paid = paidTotal(payments, draft.currency, lbpRate) + depositTotal(draft, lbpRate);
  if (draft.deposits?.length && !draft.customerId && draft.mode === 'QUICK') problems.push('Choose the customer whose deposit is used.');
  // With no products yet the automatic cash payment is still empty: only "Add at least one product" shows.
  if (draft.lines.length && payments.some((payment) => !payment.boxId)) problems.push('Every payment needs a box.');
  if (draft.lines.length && payments.some((payment) => cents(payment.amount) <= 0)) problems.push('Remove empty payments.');
  if ([...payments, ...(draft.deposits ?? [])].some((money) => money.currency !== draft.currency) && !lbpRate) problems.push('Set today\'s exchange rate first.');
  if (paid > total) problems.push('Payments are more than the total. Give the change back and enter what you keep.');
  if (draft.mode === 'QUICK' && paid !== total) problems.push('A quick sale is paid in full now.');
  if (draft.mode === 'INVOICE' && paid < total && !draft.debtDueDate) problems.push('Set the due date for what is left.');
  if (draft.mode === 'QUICK' && draft.lines.some((line) => line.stockSource === 'TRANSFER' || line.stockSource === 'WAITING')) problems.push('A quick sale leaves now. Make an invoice for stock that is not here.');
  if (draft.lines.some((line) => (line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER') && !line.stockBranchId)) problems.push('Choose where the stock comes from.');
  return problems;
}

/**
 * The request the PC's New sale route takes (see the backend's new-sale.validator).
 * `lbpRate` is the rate the screen converted split payments and deposits with: sent as
 * `paymentRate` so a sale saved later (a queued phone sale) keeps what the
 * customer was asked to pay, when that rate was in force that day.
 */
/** The prices an admin agreed to sell below the minimum at: any other price has to be agreed to again. */
export const priceSignature = (sale: Pick<SaleDraft, 'currency' | 'lines'>) =>
  JSON.stringify([sale.currency, sale.lines.map((line) => [line.productId, line.name, line.unitPrice])]);

export function buildNewSalePayload(draft: SaleDraft, idempotencyKey: string, lbpRate = 0) {
  const payments = draft.payments.filter((payment) => !isEmptyAuto(draft, payment));
  const deposits = depositAmounts(draft, lbpRate).filter((deposit) => deposit.cents > 0);
  const paying = (draft.deposits ?? []).filter((deposit) => deposits.some((paid) => paid.advanceId === deposit.advanceId));
  const crossCurrency = [...payments, ...paying].some((money) => money.currency !== draft.currency);
  const delivery = draft.mode === 'INVOICE' && draft.salesChannel !== 'SHOP_DIRECT';
  return {
    idempotencyKey,
    mode: draft.mode,
    currency: draft.currency,
    orderDate: draft.orderDate,
    ...(crossCurrency && lbpRate > 0 ? { paymentRate: String(lbpRate) } : {}),
    customerId: draft.customerId || null,
    salesChannel: draft.mode === 'QUICK' ? 'SHOP_DIRECT' : draft.salesChannel,
    ...(delivery ? {
      deliveryDate: draft.deliveryDate || null,
      deliveryFee: draft.deliveryFee || '0',
      deliveryAddressSnapshot: draft.deliveryAddress || null,
    } : {}),
    debtDueDate: draft.mode === 'INVOICE' && draft.debtDueDate ? draft.debtDueDate : null,
    notes: draft.notes.trim() || null,
    ...(draft.confirmBelowMinimum ? { confirmBelowMinimumPrice: true } : {}),
    items: draft.lines.map((line) => ({
      productId: line.productId,
      manualProductName: line.productId ? null : line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      stockSource: line.productId && line.trackStock ? line.stockSource : 'HERE',
      stockBranchId: line.productId && line.trackStock && (line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER') ? line.stockBranchId : null,
      ...(line.productId && line.trackStock && line.warehouseId && (line.stockSource === 'HERE' || line.stockSource === 'FROM_BRANCH') ? { warehouseId: line.warehouseId } : {}),
    })),
    ...(deposits.length ? { deposits: deposits.map((deposit) => ({ advanceId: deposit.advanceId, amount: fromCents(deposit.cents, draft.currency) })) } : {}),
    payments: payments.map((payment) => ({
      method: payment.method,
      currency: payment.currency,
      amount: payment.amount,
      boxId: payment.boxId,
      ...(payment.method === 'CHECK' && payment.cheque ? { cheque: chequeBody(payment.cheque) } : {}),
    })),
  };
}

export const money = (valueCents: number, currency: SaleCurrency) => currency === 'LBP'
  ? `${Math.round(valueCents / 100).toLocaleString('en-US')} LBP`
  : `$${(valueCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
