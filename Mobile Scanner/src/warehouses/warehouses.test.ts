import { describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { listOutbox, saveAction, type SaveAction } from '../offline/outbox';
import { needsGathering, placeBlocked, placeGone, placeHeld, placeStatus, type Places } from '../stock/places-model';
import { canManageWarehouses, movePayload, moveProblem, moveSummary, pendingMoves, type MoveForm } from './move-model';
import { warehousePayload } from './warehouse-form-model';

vi.mock('../offline/encrypted-photos', () => ({ copyEncryptedPhoto: vi.fn(), readEncryptedPhoto: vi.fn(), removeEncryptedPhoto: vi.fn() }));

const data = { branchId: 'a', branchName: 'Main', total: 10, shopFloor: 4, warehouses: [{ id: 'w1', name: 'Back store', quantity: 6 }] };
const places: Places = { status: 'ready', data, retry: () => {} };
const form: MoveForm = { product: { id: 'fan', name: 'Desk fan' }, from: '', to: 'w1', quantity: 2 };

describe('places', () => {
  it('tells a failed or unread answer apart from a branch without a warehouse', () => {
    expect(placeStatus({ isError: false })).toBe('loading');
    expect(placeStatus({ isError: true })).toBe('error');
    expect(placeStatus({ isError: false, data: null })).toBe('none');
    expect(placeStatus({ isError: false, data: { ...data, warehouses: [] } })).toBe('none');
    expect(placeStatus({ isError: false, data })).toBe('ready');
  });
  it('blocks saving while unknown, and on a warehouse that is no longer offered', () => {
    expect(placeBlocked({ ...places, status: 'loading', data: null })).toBe(true);
    expect(placeBlocked({ ...places, status: 'error', data: null })).toBe(true);
    expect(placeBlocked(places, 'w1')).toBe(false);
    expect(placeGone(places, 'old')).toBe(true);
    expect(placeGone({ status: 'none', data: { ...data, warehouses: [] }, retry: () => {} }, 'w1')).toBe(true);
    expect([placeHeld(data, ''), placeHeld(data, 'w1'), placeHeld(null, '')]).toEqual([4, 6, undefined]);
  });
  it('knows when the pieces exist but no single place has enough', () => {
    expect(needsGathering(data, 8)).toBe(true);
    expect(needsGathering(data, 5)).toBe(false);
    expect(needsGathering(data, 11)).toBe(false);
    expect(needsGathering({ ...data, warehouses: [] }, 8)).toBe(false);
  });
});

describe('moving stock', () => {
  it('sends exactly what the PC takes', () => {
    expect(movePayload(form)).toEqual({ productId: 'fan', quantity: 2, fromWarehouseId: null, toWarehouseId: 'w1' });
    expect(moveSummary(form, places)).toBe('Move 2 × Desk fan: Shop floor → Back store');
  });
  it('never assumes a destination and never moves more than a place holds', () => {
    expect(moveProblem({ ...form, to: null }, places)).toBe('Choose a place to move to');
    expect(moveProblem({ ...form, to: '' }, places)).toBe('Choose two different places');
    expect(moveProblem({ ...form, quantity: 5 }, places)).toBe('Only 4 there');
    expect(moveProblem({ ...form, from: 'w1', to: '', quantity: 6 }, places)).toBe('');
    expect(moveProblem({ ...form, to: 'old' }, places)).toBe('Unavailable warehouse, choose again');
    expect(moveProblem(form, { ...places, status: 'error' })).toBe('The places could not be read');
    expect(moveProblem(form, { ...places, status: 'none' })).toBe('This branch has no warehouse');
  });
  it('queues offline once however often it is saved, and shows the refusal with what to do', async () => {
    const db = await memoryDb();
    let next = 0;
    const action: SaveAction = { owner: 'device:user', submissionKey: 'move-1', type: 'warehouse.move', branchId: 'a',
      payload: { ...movePayload(form) }, summary: moveSummary(form, places) };
    const saved = await saveAction(db, action, { uuid: () => `id-${++next}` });
    const again = await saveAction(db, action, { uuid: () => `id-${++next}` });
    expect(again.id).toBe(saved.id);
    expect(await listOutbox(db)).toHaveLength(1);
    let pending = pendingMoves(await listOutbox(db), 'a', 'fan');
    expect(pending.map((row) => [row.refused, row.summary])).toEqual([[false, 'Move 2 × Desk fan: Shop floor → Back store']]);
    expect(pendingMoves(await listOutbox(db), 'b')).toEqual([]);
    expect(pendingMoves(await listOutbox(db), 'a', 'other')).toEqual([]);
    await db.exec("UPDATE outbox SET local_status='refused', result=?", [JSON.stringify({ message: 'Only 1 on the shop floor. / عربي' })]);
    pending = pendingMoves(await listOutbox(db), 'a');
    expect([pending[0]!.refused, pending[0]!.message]).toEqual([true, 'Only 1 on the shop floor.']);
    await db.exec("UPDATE outbox SET local_status='applied'");
    expect(pendingMoves(await listOutbox(db), 'a')).toEqual([]);
  });
});

describe('managing warehouses', () => {
  it('is for an admin with a direct connection to the PC only', () => {
    expect(canManageWarehouses('lan', 'ADMIN')).toBe(true);
    expect(canManageWarehouses('lan', 'EMPLOYEE')).toBe(false);
    expect(canManageWarehouses('cloud', 'ADMIN')).toBe(false);
  });
  it('shapes the PC form and refuses what the PC would', () => {
    const draft = { name: ' Back ', contact: '', phone: ' 03 ', capacity: '50', isActive: true };
    expect(warehousePayload(draft)).toEqual({ name: 'Back', contact: null, phone: '03', capacity: 50, isActive: true });
    expect(() => warehousePayload({ ...draft, name: ' ' })).toThrow(/name/);
    for (const capacity of ['0', '-1', '1.5', 'x']) expect(() => warehousePayload({ ...draft, capacity })).toThrow(/Capacity/);
  });
});
