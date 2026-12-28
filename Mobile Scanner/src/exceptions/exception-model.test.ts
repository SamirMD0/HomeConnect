import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords } from '../offline/record-store';
import { readExceptions } from './exception-store';
import {
  canCloseMissing, closePayload, exceptionCounts, exceptionPill, filterExceptions, heldForProduct, reportPayload, type ExceptionRecord,
} from './exception-model';
import { phoneHref } from '../notifications/bell-model';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { queueClose, queueReport } from './exception-actions';

const entry = (id: string, over: Partial<ExceptionRecord> = {}): ExceptionRecord => ({
  id, branchId: 'a', branchName: 'Main', kind: 'MISSING', kindLabel: 'Missing – to check', status: 'OPEN', statusLabel: 'Open', open: true,
  productId: 'p1', name: 'Fan', model: 'F40', sku: 'HC-1', barcode: null, quantity: 2, heldQuantity: 2, source: 'REPORT', reason: 'Not on shelf', notes: null,
  reportedAt: '2026-12-10T10:00:00Z', reportedById: 'u1', reportedByName: 'Ali', closeReason: null, closeReasonLabel: null, closeNote: null,
  closedAt: null, closedByName: null, salesOrderNumber: null, ageDays: 6, overdue: false,
  events: [{ id: 'ev', action: 'REPORTED', status: 'OPEN', statusLabel: 'Open', note: 'Not on shelf', byName: 'Ali', at: '2026-12-10T10:00:00Z' }],
  ...over,
});

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockImplementation(async (input: unknown) => ({ id: 'action-1', input }));
});

describe('stock exceptions on the phone', () => {
  it('reads the branch copy and splits Missing from Not sellable, oldest open first', async () => {
    const db = await memoryDb();
    await applyRecords(db, 'records', [
      { entity: 'stock_exception', id: 'e1', branchId: 'a', rev: '1', op: 'upsert', data: entry('e1', { reportedAt: '2026-12-12T10:00:00Z' }) },
      { entity: 'stock_exception', id: 'e2', branchId: 'a', rev: '2', op: 'upsert', data: entry('e2', { overdue: true, ageDays: 9, reportedAt: '2026-12-07T10:00:00Z' }) },
      { entity: 'stock_exception', id: 'e3', branchId: 'a', rev: '3', op: 'upsert', data: entry('e3', { kind: 'NOT_SELLABLE', status: 'WAITING_REPAIR', quantity: 1 }) },
      { entity: 'stock_exception', id: 'e4', branchId: 'a', rev: '4', op: 'upsert', data: entry('e4', { open: false, status: 'CLOSED', closeReason: 'FOUND', closedAt: '2026-12-11T10:00:00Z' }) },
      { entity: 'stock_exception', id: 'x', branchId: 'b', rev: '5', op: 'upsert', data: entry('x', { branchId: 'b' }) },
    ]);
    const rows = await readExceptions(db, { branchId: 'a' });
    expect(rows.map((row) => row.id).sort()).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(filterExceptions(rows, 'MISSING', 'open').map((row) => row.id)).toEqual(['e2', 'e1']);
    expect(filterExceptions(rows, 'MISSING', 'closed').map((row) => row.id)).toEqual(['e4']);
    expect(filterExceptions(rows, 'NOT_SELLABLE', 'open').map((row) => row.id)).toEqual(['e3']);
    expect(exceptionCounts(rows)).toEqual({ missing: 2, missingUnits: 4, overdue: 1, notSellable: 1 });
    expect(heldForProduct(rows, 'p1')).toEqual({ missing: 4, notSellable: 1 });
  });

  it('shows open Missing red and done entries green', () => {
    expect(exceptionPill(entry('e'))).toEqual({ label: 'Missing', tone: 'danger' });
    expect(exceptionPill(entry('e', { open: false, closeReason: 'FOUND' })).tone).toBe('success');
    expect(exceptionPill(entry('e', { open: false, closeReason: 'LOST' })).tone).toBe('neutral');
    expect(exceptionPill(entry('e', { kind: 'NOT_SELLABLE', status: 'BACK_TO_STOCK', open: false })).tone).toBe('success');
    expect(exceptionPill(entry('e', { kind: 'NOT_SELLABLE', status: 'SENT_TO_SUPPLIER' }))).toEqual({ label: 'Sent to supplier', tone: 'warning' });
  });

  it('builds a report the PC worker accepts and refuses more than is sellable', () => {
    expect(reportPayload({ productId: 'p1', kind: 'MISSING', quantity: 2, available: 3, reason: ' gone ', notes: '' }))
      .toEqual({ productId: 'p1', kind: 'MISSING', quantity: 2, reason: 'gone' });
    expect(reportPayload({ productId: 'p1', kind: 'NOT_SELLABLE', quantity: 1, available: 1, reason: 'cracked', notes: 'box ok', status: 'SENT_TO_SUPPLIER' }))
      .toEqual({ productId: 'p1', kind: 'NOT_SELLABLE', quantity: 1, reason: 'cracked', notes: 'box ok', status: 'SENT_TO_SUPPLIER' });
    expect(() => reportPayload({ productId: 'p1', kind: 'MISSING', quantity: 4, available: 3, reason: 'x', notes: '' })).toThrow('Only 3 sellable here.');
    expect(reportPayload({ productId: 'p1', kind: 'MISSING', quantity: 1, available: 3, reason: '  ', notes: '' })).toEqual({ productId: 'p1', kind: 'MISSING', quantity: 1 });
  });

  it('lets only an admin of the branch close Missing, as found or lost', () => {
    const row = entry('e1');
    expect(canCloseMissing(row, 'ADMIN', 'a')).toBe(true);
    expect(canCloseMissing(row, 'ACCOUNTANT', 'a')).toBe(false);
    expect(canCloseMissing(row, 'EMPLOYEE', 'a')).toBe(false);
    expect(canCloseMissing(row, 'ADMIN', 'b')).toBe(false);
    expect(canCloseMissing(entry('e3', { kind: 'NOT_SELLABLE', status: 'WAITING_REPAIR' }), 'ADMIN', 'a')).toBe(false);
    expect(closePayload(row, 'FOUND', ' on shelf 3 ', 'ADMIN', 'a')).toEqual({ exceptionId: 'e1', reason: 'FOUND', note: 'on shelf 3' });
    expect(() => closePayload(row, 'LOST', '', 'EMPLOYEE', 'a')).toThrow('Only an admin');
    expect(() => closePayload(row, null, '', 'ADMIN', 'a')).toThrow('Choose found or lost.');
  });

  it('queues report and close actions under the branch', async () => {
    await queueReport('k1', { productId: 'p1', kind: 'MISSING', quantity: 2, reason: 'gone' }, 'Fan', 'a');
    expect(enqueue).toHaveBeenLastCalledWith({ type: 'stock_exception.report', submissionKey: 'k1', branchId: 'a',
      payload: { productId: 'p1', kind: 'MISSING', quantity: 2, reason: 'gone' }, summary: 'Missing · 2 × Fan' });
    await queueClose('k2', { exceptionId: 'e1', reason: 'LOST' }, '2 × Fan');
    expect(enqueue).toHaveBeenLastCalledWith({ type: 'stock_exception.close', submissionKey: 'k2', payload: { exceptionId: 'e1', reason: 'LOST' }, summary: 'Lost · 2 × Fan' });
  });

  it('opens stock exception notifications on the entry', () => {
    expect(phoneHref('/inventory/stock-exceptions?entry=e1', 'STOCK_MISSING_REPORTED', 'stock_exception', 'e1')).toBe('/(tabs)/stock/exception/e1');
    expect(phoneHref('/inventory/stock-exceptions?entry=e9')).toBe('/(tabs)/stock/exception/e9');
    expect(phoneHref('/inventory/stock-exceptions')).toBe('/(tabs)/stock/exceptions');
  });
});
