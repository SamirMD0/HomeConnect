import { describe, expect, it } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { readTransferBranches, readTransfers } from './transfer-store';
import {
  addLine, canCancel, canReceive, canSend, cancelPayload, countScan, createPayload, filterTransfers, missingUnits, receivePayload,
  transferCounts, type TransferRecord, type TransferStatus,
} from './transfer-model';

const transfer = (id: string, status: TransferStatus = 'SENT', over: Partial<TransferRecord> = {}): TransferRecord => ({
  id, branchId: 'a', number: `TR-${id}`, status, fromBranch: { id: 'a', name: 'Main' }, toBranch: { id: 'b', name: 'Barja' },
  lines: [
    { id: 'l1', productId: 'p1', quantity: 3, receivedQuantity: null, shortQuantity: null, name: 'Washer', model: 'W', sku: 'HC-1', barcode: '5551234' },
    { id: 'l2', productId: 'p2', quantity: 1, receivedQuantity: null, shortQuantity: null, name: 'Fan', model: 'F', sku: 'HC-2', barcode: null },
  ],
  notes: null, shortReason: null, cancelReason: null, createdAt: `2027-01-0${id.length}T00:00:00.000Z`, createdByName: 'Rami',
  sentAt: null, sentByName: null, receivedAt: null, receivedByName: null, cancelledAt: null, cancelledByName: null, ...over,
});

describe('transfers on the phone', () => {
  const record = (entity: string, id: string, branchId: string | null, data: unknown): CloudRecord =>
    ({ entity, id, branchId, minRole: null, rev: '1', op: 'upsert', data });

  it('reads the selected branch side of each transfer, and the active branches to send to', async () => {
    const db = await memoryDb();
    await applyRecords(db, 'records', [
      record('stock_transfer_out', 't1', 'a', transfer('t1')),
      record('stock_transfer_in', 't1', 'b', transfer('t1', 'SENT', { branchId: 'b' })),
      record('stock_transfer_out', 't2', 'c', transfer('t2')),
      record('transfer_branch', 'b', null, { id: 'b', name: 'Barja', isActive: true }),
      record('transfer_branch', 'z', null, { id: 'z', name: 'Closed', isActive: false }),
    ]);
    expect((await readTransfers(db, { branchId: 'a' })).map((item) => [item.id, item.branchId])).toEqual([['t1', 'a']]);
    expect((await readTransfers(db, { branchId: 'b' })).map((item) => [item.id, item.branchId])).toEqual([['t1', 'b']]);
    expect((await readTransferBranches(db)).map((branch) => branch.name)).toEqual(['Barja']);
  });

  it('filters by what each branch has to do', () => {
    const list = [transfer('t', 'DRAFT'), transfer('tt', 'SENT'), transfer('ttt', 'RECEIVED')];
    expect(transferCounts(list, 'a')).toMatchObject({ send: 1, way: 1, receive: 0, done: 1, all: 3 });
    expect(transferCounts(list, 'b')).toMatchObject({ send: 0, way: 0, receive: 1, done: 1, all: 3 });
    expect(filterTransfers(list, 'all', 'a').map((item) => item.id)).toEqual(['ttt', 'tt', 't']);
  });

  it('offers each move only where the PC allows it', () => {
    expect(canSend(transfer('t', 'DRAFT'), 'a')).toBe(true);
    expect(canSend(transfer('t', 'DRAFT'), 'b')).toBe(false);
    expect(canReceive(transfer('t'), 'b')).toBe(true);
    expect(canReceive(transfer('t'), 'a')).toBe(false);
    expect(canCancel(transfer('t', 'DRAFT'), 'a', 'EMPLOYEE')).toBe(true);
    expect(canCancel(transfer('t'), 'a', 'EMPLOYEE')).toBe(false);
    expect(canCancel(transfer('t'), 'a', 'ADMIN')).toBe(true);
    expect(canCancel(transfer('t', 'RECEIVED'), 'a', 'ADMIN')).toBe(false);
    expect(canCancel(transfer('t'), 'b', 'ADMIN')).toBe(false);
  });

  it('builds a new transfer from the lines, counting repeats', () => {
    const lines = addLine(addLine([], { id: 'p1', name: 'Washer' }), { id: 'p1', name: 'Washer' });
    expect(lines).toEqual([{ productId: 'p1', name: 'Washer', quantity: 2 }]);
    expect(createPayload({ fromBranchId: 'a', toBranchId: 'b', lines, notes: '  ' })).toEqual({ fromBranchId: 'a', toBranchId: 'b', items: [{ productId: 'p1', quantity: 2 }] });
    for (const bad of [{ toBranchId: '' }, { toBranchId: 'a' }, { lines: [] }, { lines: [{ productId: 'p', name: 'n', quantity: 0 }] }])
      expect(() => createPayload({ fromBranchId: 'a', toBranchId: 'b', lines, notes: '', ...bad })).toThrow();
  });

  it('counts scans by barcode or SKU up to what was sent', () => {
    let counted = countScan(transfer('t'), {}, '5551234').counted;
    counted = countScan(transfer('t'), counted, 'hc-2').counted;
    expect(counted).toEqual({ l1: 1, l2: 1 });
    expect(countScan(transfer('t'), counted, 'HC-2').message).toBe('Fan: all already counted');
    expect(countScan(transfer('t'), counted, '000000').message).toBe('Not on this transfer');
    expect(missingUnits(transfer('t'), counted)).toBe(2);
  });

  it('receives everything, or short only for an admin', () => {
    expect(receivePayload(transfer('t'), { l1: 3, l2: 1 }, 'EMPLOYEE', 'ignored')).toEqual({ transferId: 't',
      items: [{ lineId: 'l1', receivedQuantity: 3, shortQuantity: 0 }, { lineId: 'l2', receivedQuantity: 1, shortQuantity: 0 }] });
    expect(() => receivePayload(transfer('t'), { l1: 2, l2: 1 }, 'EMPLOYEE', 'broken')).toThrow(/Only an admin/);
    expect(receivePayload(transfer('t'), { l1: 2, l2: 1 }, 'ADMIN', ' ')).not.toHaveProperty('shortReason');
    expect(receivePayload(transfer('t'), { l1: 2, l2: 1 }, 'ADMIN', 'broken')).toMatchObject({ shortReason: 'broken',
      items: [{ lineId: 'l1', receivedQuantity: 2, shortQuantity: 1 }, { lineId: 'l2', receivedQuantity: 1, shortQuantity: 0 }] });
    expect(() => receivePayload(transfer('t'), { l1: 4, l2: 1 }, 'ADMIN', '')).toThrow();
  });

  it('cancels with or without a note, and the status it saw', () => {
    expect(cancelPayload(transfer('t', 'DRAFT'), ' wrong ', 'a', 'EMPLOYEE')).toEqual({ transferId: 't', fromStatus: 'DRAFT', reason: 'wrong' });
    expect(cancelPayload(transfer('t', 'DRAFT'), ' ', 'a', 'EMPLOYEE')).toEqual({ transferId: 't', fromStatus: 'DRAFT' });
    expect(() => cancelPayload(transfer('t'), 'x', 'a', 'EMPLOYEE')).toThrow();
  });
});
