import { describe, expect, it } from 'vitest';
import {
  MAX_PRINT_PRODUCTS, addProduct, cardSummary, clampCopies, jobDetail, jobList, jobPill, needsCardList, printRequestPayload, removeProduct, requestLabel,
  toggleAll, toggleOne, waitingCount, type CardProduct, type CardStatusRecord, type PrintJobRecord,
} from './card-model';

const status = (over: Partial<CardStatusRecord> = {}): CardStatusRecord => ({ status: 'CURRENT', hasTemplate: true, templateId: 't1', templateName: 'Shelf card',
  lastPrintedAt: '2026-12-01T10:00:00.000Z', lastPrintedPrice: '100.00', lastPrintedCurrency: 'USD', lastPrintedVia: 'DESKTOP', currentPrice: '100.00', currentCurrency: 'USD', ...over });
const product = (id: string, name: string, card?: Partial<CardStatusRecord>, isActive = true): CardProduct => ({ id, name, sku: `SKU-${id}`, isActive, cardStatus: card ? status(card) : null });
const job = (over: Partial<PrintJobRecord> = {}): PrintJobRecord => ({ id: 'j1', branchId: 'b', kind: 'PRICING_CARD', status: 'WAITING', copies: 1, note: null, templateId: null, templateName: null,
  items: [{ productId: 'p1', name: 'Washer', model: null, sku: 'S1', barcode: null }], createdAt: '2026-12-10T10:00:00.000Z', printedAt: null, printedByName: null,
  dismissedAt: null, dismissedByName: null, dismissReason: null, ...over });

describe('card summary', () => {
  it('says what the PC sent, never more', () => {
    expect(cardSummary(status({ status: 'PRICE_CHANGED', currentPrice: '120.00' }))).toMatchObject({ label: 'Needs new card', needsNewCard: true, canPrintCard: true, tone: 'warning' });
    expect(cardSummary(status())).toMatchObject({ label: 'Card is current', needsNewCard: false, tone: 'success' });
    expect(cardSummary(status({ status: 'NEVER_PRINTED', lastPrintedAt: null, lastPrintedPrice: null, lastPrintedVia: null }))).toMatchObject({ label: 'Never printed', needsNewCard: false });
    expect(cardSummary(status({ status: 'NO_TEMPLATE', hasTemplate: false, templateName: null }))).toMatchObject({ label: 'No card template', canPrintCard: false });
  });
  it('shows the price on the card, the template and the last print', () => {
    const rows = cardSummary(status({ status: 'PRICE_CHANGED', currentPrice: '120.00' })).rows;
    expect(rows.map(([label]) => label)).toEqual(['Price on the card', 'Template', 'Last printed']);
    expect(rows[0]![1]).toContain('120');
    expect(rows[1]![1]).toBe('Shelf card');
    expect(rows[2]![1]).toContain('100');
  });
  it('waits for the PC when the product has no status yet', () => {
    expect(cardSummary(null)).toMatchObject({ known: false, label: 'Waiting for the shop PC', needsNewCard: false });
    expect(cardSummary(undefined).rows).toEqual([]);
  });
});

describe('needs new card list', () => {
  it('lists only products the PC says changed, by name, without archived ones', () => {
    const list = needsCardList([product('1', 'Zed', { status: 'PRICE_CHANGED' }), product('2', 'Ahmad', { status: 'CURRENT' }), product('3', 'Beta', { status: 'PRICE_CHANGED' }),
      product('4', 'Old', { status: 'PRICE_CHANGED' }, false), product('5', 'None')]);
    expect(list.map((item) => item.name)).toEqual(['Beta', 'Zed']);
  });
  it('select all picks everyone, and clears when everyone is already picked', () => {
    expect(toggleAll(['a', 'b'], [])).toEqual(['a', 'b']);
    expect(toggleAll(['a', 'b'], ['a'])).toEqual(['a', 'b']);
    expect(toggleAll(['a', 'b'], ['b', 'a'])).toEqual([]);
    expect(toggleAll([], [])).toEqual([]);
  });
  it('select all stops at one request\'s limit', () => {
    const ids = Array.from({ length: 130 }, (_, index) => `p${index}`);
    expect(toggleAll(ids, [])).toHaveLength(MAX_PRINT_PRODUCTS);
  });
  it('toggles one product', () => {
    expect(toggleOne(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleOne(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('products scanned into one request', () => {
  it('adds each product once and says so when it is scanned again', () => {
    const first = addProduct([], product('1', 'A'));
    expect(first.list).toHaveLength(1);
    const again = addProduct(first.list, product('1', 'A'));
    expect(again.list).toHaveLength(1);
    expect(again.message).toBe('Already on the list');
  });
  it('stops at the request limit', () => {
    const full = Array.from({ length: MAX_PRINT_PRODUCTS }, (_, index) => product(String(index), `P${index}`));
    expect(addProduct(full, product('x', 'X')).message).toMatch(/up to 100/);
    expect(removeProduct(full, '3')).toHaveLength(MAX_PRINT_PRODUCTS - 1);
  });
});

describe('print request payload', () => {
  it('has exactly the fields the worker accepts', () => {
    expect(printRequestPayload({ kind: 'PRICING_CARD', productIds: ['a', 'b', 'a'], copies: 2, note: '  front window ' })).toEqual({ kind: 'PRICING_CARD', productIds: ['a', 'b'], copies: 2, note: 'front window' });
    const plain = printRequestPayload({ kind: 'LABEL', productIds: ['a'], copies: 1 });
    expect(plain).toEqual({ kind: 'LABEL', productIds: ['a'], copies: 1 });
    expect('note' in plain).toBe(false);
  });
  it('refuses an empty request, too many products and bad copies', () => {
    expect(() => printRequestPayload({ kind: 'LABEL', productIds: [], copies: 1 })).toThrow('Choose at least one product.');
    expect(() => printRequestPayload({ kind: 'LABEL', productIds: Array.from({ length: 101 }, (_, i) => `p${i}`), copies: 1 })).toThrow(/up to 100/);
    for (const copies of [0, 21, 1.5]) expect(() => printRequestPayload({ kind: 'LABEL', productIds: ['a'], copies })).toThrow(/1 to 20 copies/);
  });
  it('keeps copies between 1 and 20', () => {
    expect([0, 1, 7, 99, NaN].map(clampCopies)).toEqual([1, 1, 7, 20, 1]);
  });
  it('words the summary the outbox shows', () => {
    expect(requestLabel('PRICING_CARD', 3, 1)).toBe('Price cards · 3 products');
    expect(requestLabel('LABEL', 1, 4)).toBe('Labels · 1 product × 4');
  });
});

describe('my print requests', () => {
  it('lists waiting first, then newest', () => {
    const list = jobList([job({ id: 'old', status: 'PRINTED', createdAt: '2026-12-01T00:00:00.000Z' }), job({ id: 'new', status: 'PRINTED', createdAt: '2026-12-09T00:00:00.000Z' }),
      job({ id: 'wait', createdAt: '2026-11-30T00:00:00.000Z' })]);
    expect(list.map((item) => item.id)).toEqual(['wait', 'new', 'old']);
    expect(waitingCount(list)).toBe(1);
  });
  it('shows the status and who handled it', () => {
    expect(jobPill(job())).toEqual({ label: 'Waiting at the shop', tone: 'warning' });
    expect(jobPill(job({ status: 'PRINTED' }))).toEqual({ label: 'Printed', tone: 'success' });
    expect(jobPill(job({ status: 'DISMISSED' }))).toEqual({ label: 'Dismissed', tone: 'danger' });
    expect(jobDetail(job({ status: 'PRINTED', printedByName: 'Rami', printedAt: '2026-12-10T12:00:00.000Z' }))).toContain('Printed by Rami');
    expect(jobDetail(job({ status: 'DISMISSED', dismissedByName: 'Admin', dismissReason: 'Wrong price' }))).toBe('Dismissed by Admin: Wrong price');
  });
});
