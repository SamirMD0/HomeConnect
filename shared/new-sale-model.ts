/**
 * M10 New sale page: the pure pieces (no React). The PC backend recomputes
 * every total and refuses anything wrong; these figures only guide the cashier.
 */
export type SaleMode = 'QUICK' | 'INVOICE';
export type SaleCurrency = 'USD' | 'LBP';
export type StockSource = 'HERE' | 'FROM_BRANCH' | 'TRANSFER' | 'WAITING';
export type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHECK';

export interface BranchStock { id: string; name: string; code?: string; quantity: number }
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
}
export interface ChequeDraft { number: string; bankName: string; partyName: string; issueDate: string; dueDate: string }
export interface SalePayment { key: string; method: PaymentMethod; currency: SaleCurrency; amount: string; boxId: string; cheque?: ChequeDraft }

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
}

/** Checks the cashier can see before saving. Empty means ready. */
export function saleProblems(draft: SaleDraft, lbpRate: number, canInvoice: boolean): string[] {
  const problems: string[] = [];
  if (!draft.lines.length) problems.push('Add at least one product.');
  if (draft.mode === 'INVOICE' && !canInvoice) problems.push('Only an accountant or an admin makes invoices.');
  if (draft.mode === 'INVOICE' && !draft.customerId) problems.push('Choose the customer for the invoice.');
  const total = saleTotal(draft.lines, draft.salesChannel === 'SHOP_DIRECT' ? '0' : draft.deliveryFee);
  const paid = paidTotal(draft.payments, draft.currency, lbpRate);
  if (draft.payments.some((payment) => !payment.boxId)) problems.push('Every payment needs a box.');
  if (draft.payments.some((payment) => cents(payment.amount) <= 0)) problems.push('Remove empty payments.');
  if (draft.payments.some((payment) => payment.currency !== draft.currency) && !lbpRate) problems.push('Set today\'s exchange rate first.');
  if (paid > total) problems.push('Payments are more than the total. Give the change back and enter what you keep.');
  if (draft.mode === 'QUICK' && paid !== total) problems.push('A quick sale is paid in full now.');
  if (draft.mode === 'INVOICE' && paid < total && !draft.debtDueDate) problems.push('Set the due date for what is left.');
  if (draft.mode === 'QUICK' && draft.lines.some((line) => line.stockSource === 'TRANSFER' || line.stockSource === 'WAITING')) problems.push('A quick sale leaves now. Make an invoice for stock that is not here.');
  if (draft.lines.some((line) => (line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER') && !line.stockBranchId)) problems.push('Choose where the stock comes from.');
  return problems;
}

/**
 * The request the PC's New sale route takes (see the backend's new-sale.validator).
 * `lbpRate` is the rate the screen converted split payments with: sent as
 * `paymentRate` so a sale saved later (a queued phone sale) keeps what the
 * customer was asked to pay, when that rate was in force that day.
 */
export function buildNewSalePayload(draft: SaleDraft, idempotencyKey: string, lbpRate = 0) {
  const crossCurrency = draft.payments.some((payment) => payment.currency !== draft.currency);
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
    items: draft.lines.map((line) => ({
      productId: line.productId,
      manualProductName: line.productId ? null : line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      stockSource: line.productId && line.trackStock ? line.stockSource : 'HERE',
      stockBranchId: line.productId && line.trackStock && (line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER') ? line.stockBranchId : null,
    })),
    payments: draft.payments.map((payment) => ({
      method: payment.method,
      currency: payment.currency,
      amount: payment.amount,
      boxId: payment.boxId,
      ...(payment.method === 'CHECK' && payment.cheque ? { cheque: payment.cheque } : {}),
    })),
  };
}

export const money = (valueCents: number, currency: SaleCurrency) => currency === 'LBP'
  ? `${Math.round(valueCents / 100).toLocaleString('en-US')} LBP`
  : `$${(valueCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
