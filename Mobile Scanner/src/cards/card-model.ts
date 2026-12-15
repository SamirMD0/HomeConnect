import { formatMoney } from '@shared/money-format';
import type { KitTone } from '../kit/tone';

/**
 * Price cards and labels (M6) on the phone, as plain data so it can be tested. The shop PC renders and
 * prints; it also decides whether a card is out of date. The phone shows the status the PC sent with the
 * product, and sends a print request for the shop to print. It never draws or prices a card.
 */
export type CardState = 'NO_TEMPLATE' | 'NEVER_PRINTED' | 'CURRENT' | 'PRICE_CHANGED';
export type PrintKind = 'PRICING_CARD' | 'LABEL';
export type PrintJobState = 'WAITING' | 'PRINTED' | 'DISMISSED';
export const MAX_PRINT_PRODUCTS = 100;
export const MAX_COPIES = 20;

/** `cardStatus` on a product record: where the product stands on its price card. */
export interface CardStatusRecord {
  status: CardState; hasTemplate: boolean; templateId: string | null; templateName: string | null;
  lastPrintedAt: string | null; lastPrintedPrice: string | null; lastPrintedCurrency: string | null; lastPrintedVia: 'DESKTOP' | 'PHONE_REQUEST' | null;
  currentPrice: string | null; currentCurrency: string | null;
}
/** The fields of a product record the card screens use. */
export interface CardProduct {
  id: string; name: string; model?: string | null; sku: string; barcode?: string | null; isActive?: boolean;
  priceCurrency?: string | null; cardStatus?: CardStatusRecord | null;
}
/** A `print_job` record: my request, with its status. */
export interface PrintJobRecord {
  id: string; branchId: string; kind: PrintKind; status: PrintJobState; copies: number; note: string | null;
  templateId: string | null; templateName: string | null;
  items: { productId: string; name: string; model: string | null; sku: string; barcode: string | null }[];
  createdAt: string; printedAt: string | null; printedByName: string | null;
  dismissedAt: string | null; dismissedByName: string | null; dismissReason: string | null;
}

export const kindLabel = (kind: PrintKind) => (kind === 'PRICING_CARD' ? 'Price cards' : 'Labels');
export const KINDS: { value: PrintKind; label: string }[] = [{ value: 'PRICING_CARD', label: 'Price cards' }, { value: 'LABEL', label: 'Labels' }];

const money = (value: string | null, currency: string | null) => (value ? formatMoney(value, (currency === 'LBP' ? 'LBP' : 'USD')) : null);

/** The price card block of a product screen. */
export function cardSummary(status: CardStatusRecord | null | undefined): {
  known: boolean; label: string; tone: KitTone; needsNewCard: boolean; canPrintCard: boolean; rows: [string, string | null][];
} {
  if (!status) return { known: false, label: 'Waiting for the shop PC', tone: 'neutral', needsNewCard: false, canPrintCard: true, rows: [] };
  const rows: [string, string | null][] = [
    ['Price on the card', money(status.currentPrice, status.currentCurrency)],
    ['Template', status.templateName],
    ['Last printed', status.lastPrintedAt ? `${new Date(status.lastPrintedAt).toLocaleDateString('en-GB')}${status.lastPrintedPrice ? ` at ${money(status.lastPrintedPrice, status.lastPrintedCurrency)}` : ''}` : 'Never'],
  ];
  switch (status.status) {
    case 'NO_TEMPLATE': return { known: true, label: 'No card template', tone: 'warning', needsNewCard: false, canPrintCard: false, rows };
    case 'NEVER_PRINTED': return { known: true, label: 'Never printed', tone: 'neutral', needsNewCard: false, canPrintCard: true, rows };
    case 'PRICE_CHANGED': return { known: true, label: 'Needs new card', tone: 'warning', needsNewCard: true, canPrintCard: true, rows };
    default: return { known: true, label: 'Card is current', tone: 'success', needsNewCard: false, canPrintCard: true, rows };
  }
}
export const needsNewCard = (product: Pick<CardProduct, 'cardStatus'>) => product.cardStatus?.status === 'PRICE_CHANGED';
/** The shop's "cards to reprint" list: products whose price changed since their last printed card. */
export const needsCardList = <T extends CardProduct>(products: T[]) =>
  products.filter((product) => product.isActive !== false && needsNewCard(product)).sort((a, b) => a.name.localeCompare(b.name));

/** The list of products chosen for one request: each once, up to the PC's limit. */
export function addProduct<T extends { id: string }>(list: T[], product: T): { list: T[]; message?: string } {
  if (list.some((item) => item.id === product.id)) return { list, message: 'Already on the list' };
  if (list.length >= MAX_PRINT_PRODUCTS) return { list, message: `One request holds up to ${MAX_PRINT_PRODUCTS} products` };
  return { list: [...list, product] };
}
export const removeProduct = <T extends { id: string }>(list: T[], id: string) => list.filter((item) => item.id !== id);
export const clampCopies = (value: number) => (Number.isFinite(value) ? Math.max(1, Math.min(MAX_COPIES, Math.floor(value))) : 1);

/** Select-all for the needs-new-card list: every id (up to one request's limit), or none when all are already chosen. */
export function toggleAll(ids: string[], chosen: string[]): string[] {
  const all = ids.slice(0, MAX_PRINT_PRODUCTS);
  return all.length > 0 && all.every((id) => chosen.includes(id)) ? [] : all;
}
export const toggleOne = (chosen: string[], id: string) => (chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]);

export interface PrintRequestPayload { kind: PrintKind; productIds: string[]; copies: number; note?: string }
/** The request the worker accepts. Throws a sentence the screen shows. */
export function printRequestPayload(input: { kind: PrintKind; productIds: string[]; copies: number; note?: string }): PrintRequestPayload {
  const productIds = [...new Set(input.productIds)];
  if (!productIds.length) throw new Error('Choose at least one product.');
  if (productIds.length > MAX_PRINT_PRODUCTS) throw new Error(`One request holds up to ${MAX_PRINT_PRODUCTS} products.`);
  if (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > MAX_COPIES) throw new Error(`Choose 1 to ${MAX_COPIES} copies.`);
  const note = input.note?.trim();
  return { kind: input.kind, productIds, copies: input.copies, ...(note ? { note: note.slice(0, 500) } : {}) };
}
export const requestLabel = (kind: PrintKind, count: number, copies: number) =>
  `${kindLabel(kind)} · ${count} ${count === 1 ? 'product' : 'products'}${copies > 1 ? ` × ${copies}` : ''}`;

/** My requests, waiting first and then newest first. */
export function jobList(jobs: PrintJobRecord[]) {
  const rank = (job: PrintJobRecord) => (job.status === 'WAITING' ? 0 : 1);
  return [...jobs].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}
export function jobPill(job: Pick<PrintJobRecord, 'status'>): { label: string; tone: KitTone } {
  if (job.status === 'PRINTED') return { label: 'Printed', tone: 'success' };
  if (job.status === 'DISMISSED') return { label: 'Dismissed', tone: 'danger' };
  return { label: 'Waiting at the shop', tone: 'warning' };
}
/** One line under a request: who printed or dismissed it, and why. */
export function jobDetail(job: PrintJobRecord): string {
  if (job.status === 'PRINTED') return `Printed${job.printedByName ? ` by ${job.printedByName}` : ''}${job.printedAt ? ` · ${new Date(job.printedAt).toLocaleString('en-GB')}` : ''}`;
  if (job.status === 'DISMISSED') return `Dismissed${job.dismissedByName ? ` by ${job.dismissedByName}` : ''}${job.dismissReason ? `: ${job.dismissReason}` : ''}`;
  return `Sent ${new Date(job.createdAt).toLocaleString('en-GB')}`;
}
export const waitingCount = (jobs: PrintJobRecord[]) => jobs.filter((job) => job.status === 'WAITING').length;
