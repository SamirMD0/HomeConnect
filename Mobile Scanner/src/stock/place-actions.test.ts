import { describe, expect, it } from 'vitest';
import {
  BRING_TOGETHER, PLACE_GONE, PLACES_FAILED, countBelowWarehouses, movementPlace, takeProblem, type Places,
} from './places-model';
import {
  addCountScan, buildCloudMovementPayload, buildMovementPayload, buildReceivingPayload, countPayload, initialCount, initialReceive,
} from './stock-logic';
import { newPurchaseLine, toApiLine } from '../screens/supplier-purchase-form';
import { createReturnPayload, askedPlace, setCondition, setPlace, setQuantity, type ReturnableOrder } from '../returns/return-model';
import { reportPayload } from '../exceptions/exception-model';
import { linePlaces, productPlaces, receivePayload, type TransferRecord } from '../transfers/transfer-model';

/** B04C3: every action names a warehouse only when one was chosen, so without one it is what it was before. */
const data = { branchId: 'b', branchName: 'Main', total: 10, shopFloor: 3, warehouses: [{ id: 'w1', name: 'Back', quantity: 5 }, { id: 'w2', name: 'Roof', quantity: 2 }] };
const ready: Places = { status: 'ready', data, retry: () => {} };
const none: Places = { status: 'none', data: { ...data, shopFloor: 10, warehouses: [] }, retry: () => {} };
const failed: Places = { status: 'error', data: null, retry: () => {} };

describe('taking goods out of a place', () => {
  it('leaves a branch without a warehouse alone', () => {
    expect(takeProblem(none, '', 99)).toBe('');
    expect(movementPlace(none, '', 'MANUAL_REMOVE', 10).now).toBe(10);
    expect(movementPlace(none, '', 'MANUAL_REMOVE', 10).problem(99)).toBe('');
    expect(movementPlace(none, '', 'STOCK_COUNT', 10).problem(0)).toBe('');
  });
  it('blocks a short place, a place that is gone and places that could not be read', () => {
    expect(takeProblem(ready, '', 3)).toBe('');
    expect(takeProblem(ready, '', 4)).toContain('Shop floor holds 3, needed 4');
    expect(takeProblem(ready, 'w1', 5)).toBe('');
    expect(takeProblem(ready, '', 6)).toBe(BRING_TOGETHER);
    expect(takeProblem(ready, 'old', 1)).toBe(PLACE_GONE);
    expect(takeProblem(failed, '', 1)).toBe(PLACES_FAILED);
  });
  it('reads the chosen place for a stock change', () => {
    expect(movementPlace(ready, '', 'MANUAL_ADD', 10).now).toBe(3);
    expect(movementPlace(ready, 'w1', 'STOCK_COUNT', 10).now).toBe(5);
    expect(movementPlace(ready, '', 'STOCK_COUNT', 10).now).toBe(10);
    expect(movementPlace(ready, 'w2', 'DAMAGE_LOSS', 10).problem(3)).toContain('Roof holds 2');
    expect(movementPlace(ready, '', 'MANUAL_ADD', 10).problem(50)).toBe('');
  });
  it('will not count the whole branch below what the warehouses hold', () => {
    expect(countBelowWarehouses(data, 6)).toContain('Count the warehouse itself first');
    expect(countBelowWarehouses(data, 7)).toBe('');
    expect(movementPlace(ready, '', 'STOCK_COUNT', 10).problem(6)).toContain('warehouses of this branch hold 7');
    expect(movementPlace(ready, 'w1', 'STOCK_COUNT', 10).problem(0)).toBe('');
  });
});

describe('what each action sends', () => {
  const movement = { type: 'MANUAL_ADD' as const, quantity: '2', reason: 'Correction', note: '' };
  it('add and remove stock', () => {
    expect(Object.keys(buildCloudMovementPayload({ productId: 'p', ...movement, warehouseId: '' }))).toEqual(['productId', 'stockScope', 'movementType', 'quantity', 'reason', 'note']);
    expect(buildCloudMovementPayload({ productId: 'p', ...movement, warehouseId: 'w1' })).toMatchObject({ warehouseId: 'w1' });
    expect(buildMovementPayload({ ...movement, expectedBefore: 5, warehouseId: '' })).not.toHaveProperty('warehouseId');
    expect(buildMovementPayload({ ...movement, expectedBefore: 5, warehouseId: 'w1' })).toMatchObject({ warehouseId: 'w1', expectedBefore: 5 });
  });
  it('a change on the shop floor is checked by the PC against the branch total', () => {
    const at = movementPlace(ready, '', 'MANUAL_REMOVE', 10);
    expect([at.now, at.expectedBefore]).toEqual([3, 10]);
    const send = (quantity: string) => buildMovementPayload({ ...movement, type: 'MANUAL_REMOVE', quantity, available: at.now, expectedBefore: at.expectedBefore!, warehouseId: '' });
    expect(send('3').expectedBefore).toBe(10);
    expect(() => send('4')).toThrow('only 3 in stock');
    expect(movementPlace(ready, 'w1', 'MANUAL_ADD', 10).expectedBefore).toBe(5);
    expect(movementPlace(none, '', 'MANUAL_ADD', 10).expectedBefore).toBe(10);
  });
  it('count of a warehouse starts from what that warehouse holds', () => {
    const product = { id: 'p', name: 'Fan', sku: 'F1', stockQuantity: 10, trackStock: true, branchQuantities: [] };
    const whole = addCountScan(initialCount(), product);
    expect(whole.lines[0]!.expected).toBe(10);
    expect(countPayload(whole, whole.lines[0]!)).not.toHaveProperty('warehouseId');
    const place = addCountScan({ ...initialCount(), warehouseId: 'w1' }, product, 5);
    expect(place.lines[0]!.expected).toBe(5);
    expect(countPayload(place, place.lines[0]!)).toMatchObject({ warehouseId: 'w1', expectedBefore: 5 });
    expect(() => addCountScan({ ...initialCount(), warehouseId: 'w1' }, product)).toThrow('Could not read');
  });
  it('receiving from a supplier', () => {
    const form = { ...initialReceive('2026-01-02'), lines: [{ productId: 'p', name: 'Fan', sku: 'F1', quantity: 1 }, { productId: 'q', name: 'TV', sku: 'T1', quantity: 2, warehouseId: 'w1' }] };
    expect(buildReceivingPayload(form, 'key', '2026-01-02').items).toEqual([{ productId: 'p', quantity: 1 }, { productId: 'q', quantity: 2, warehouseId: 'w1' }]);
  });
  it('a supplier invoice line, only when stock is received', () => {
    const line = { ...newPurchaseLine('k'), product: { id: 'p' } as never, quantity: '1', unitPrice: '2', warehouseId: 'w1' };
    expect(toApiLine(line, 'USD', true)).toMatchObject({ warehouseId: 'w1' });
    expect(toApiLine(line, 'USD', false)).not.toHaveProperty('warehouseId');
    expect(toApiLine({ ...line, warehouseId: undefined }, 'USD', true)).not.toHaveProperty('warehouseId');
  });
  it('transfer send and receive', () => {
    expect(linePlaces([{ id: 'l1' }, { id: 'l2' }], { l2: 'w1' })).toEqual([{ lineId: 'l2', warehouseId: 'w1' }]);
    expect(linePlaces([{ id: 'l1' }], {})).toEqual([]);
    expect(productPlaces([{ productId: 'p', name: 'Fan', quantity: 1 }], { p: 'w1', gone: 'w2' })).toEqual([{ productId: 'p', warehouseId: 'w1' }]);
    const transfer = { id: 't', lines: [{ id: 'l1', quantity: 2, name: 'Fan' }, { id: 'l2', quantity: 1, name: 'TV' }] } as unknown as TransferRecord;
    expect(receivePayload(transfer, { l1: 2, l2: 1 }, 'ADMIN', '', { l1: 'w1' }).items).toEqual([
      { lineId: 'l1', receivedQuantity: 2, shortQuantity: 0, warehouseId: 'w1' }, { lineId: 'l2', receivedQuantity: 1, shortQuantity: 0 },
    ]);
    // Nothing arrived, so there is nothing to put anywhere.
    expect(receivePayload(transfer, { l1: 0, l2: 1 }, 'ADMIN', 'lost', { l1: 'w1' }).items[0]).not.toHaveProperty('warehouseId');
  });
  it('a customer return names a place for sellable items only', () => {
    const order = { id: 'o', orderNumber: 'S1', fulfillmentStatus: 'DELIVERED', currency: 'USD', items: [{ id: 'i', productNameSnapshot: 'Fan', quantity: 2 }] } as ReturnableOrder;
    const picks = setPlace(setQuantity(order, {}, 'i', 1), 'i', 'w1');
    const send = (chosen: typeof picks) => createReturnPayload({ order, picks: chosen, refundMethod: 'NONE', reason: 'changed mind' }).items[0]!;
    expect(send(picks)).toMatchObject({ warehouseId: 'w1' });
    expect(send(setQuantity(order, picks, 'i', 2))).toMatchObject({ warehouseId: 'w1', quantity: 2 });
    expect(send(setCondition(picks, 'i', 'DAMAGED'))).not.toHaveProperty('warehouseId');
    expect(send(setPlace(picks, 'i', ''))).not.toHaveProperty('warehouseId');
  });
  it('says where an approval would put the goods', () => {
    const line = { productName: 'Fan', quantity: 1, stockDisposition: 'SELLABLE' as const, conditionNote: null, warehouseId: 'w1' };
    expect(askedPlace(line, [{ id: 'w1', name: 'Back', isActive: true }])).toBe('To Back');
    expect(askedPlace(line, [{ id: 'w1', name: 'Back', isActive: false }])).toContain('goes to the shop floor');
    expect(askedPlace(line, null)).toContain('not on this phone');
    expect(askedPlace({ ...line, warehouseId: undefined }, null)).toBe('');
    expect(askedPlace({ ...line, stockDisposition: 'DAMAGED' }, null)).toBe('');
  });
  it('a Missing or Not sellable report', () => {
    const report = { productId: 'p', kind: 'MISSING' as const, quantity: 1, available: 3, reason: 'gone', notes: '' };
    expect(reportPayload({ ...report, warehouseId: '' })).toEqual({ productId: 'p', kind: 'MISSING', quantity: 1, reason: 'gone' });
    expect(reportPayload({ ...report, warehouseId: 'w1' })).toMatchObject({ warehouseId: 'w1' });
  });
});
