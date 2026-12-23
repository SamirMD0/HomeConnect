import { describe, expect, it } from 'vitest';
import {
  addRead, MAX_LOCAL_READS, mergeActivity, NO_READS, parseReads, phoneHref, readAll, sortNotifications, timeAgo, unreadCount, withReads,
  type ActivityRow, type BellNotification,
} from './bell-model';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const note = (id: string, createdAt: string, extra: Partial<BellNotification> = {}): BellNotification => ({
  id, kind: 'ACTION_APPLIED', title: id, body: null, amount: null, currency: null, entityType: null, entityId: null, route: null, createdAt, readAt: null, ...extra,
});
const row = (id: string, kind: ActivityRow['kind'], occurredAt: string): ActivityRow => ({
  id, kind, title: id, amount: '10.00', currency: 'USD', actor: 'Sam', occurredAt, route: null,
});

describe('bell notifications on the phone', () => {
  it('sorts newest first and drops what is older than 14 days', () => {
    const items = sortNotifications([
      note('old', '2026-11-30T12:00:00Z'),
      note('a', '2026-12-16T10:00:00Z'),
      note('b', '2026-12-16T11:00:00Z'),
    ], NOW);
    expect(items.map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('keeps read state on the phone: one at a time, or all up to now', () => {
    const items = [note('a', '2026-12-16T10:00:00Z'), note('b', '2026-12-16T11:00:00Z')];
    expect(unreadCount(withReads(items, NO_READS))).toBe(2);
    const one = addRead(NO_READS, 'a');
    expect(unreadCount(withReads(items, one))).toBe(1);
    const all = readAll(items, '2026-12-16T11:30:00Z');
    expect(unreadCount(withReads(items, all))).toBe(0);
    // A newer notification after "mark all read" is unread again.
    expect(unreadCount(withReads([...items, note('c', '2026-12-16T11:45:00Z')], all))).toBe(1);
    // The PC's own read time counts too (shop Wi-Fi).
    expect(unreadCount([note('d', '2026-12-16T11:00:00Z', { readAt: '2026-12-16T11:10:00Z' })])).toBe(0);
  });

  it('caps the stored read ids and survives a broken stored value', () => {
    let reads = NO_READS;
    for (let index = 0; index < MAX_LOCAL_READS + 20; index += 1) reads = addRead(reads, `id-${index}`);
    expect(reads.ids).toHaveLength(MAX_LOCAL_READS);
    expect(parseReads('not json')).toEqual(NO_READS);
    expect(parseReads(null)).toEqual(NO_READS);
  });
});

describe('recent activity on the phone', () => {
  it('merges every branch feed, newest first, without repeats, and filters by type', () => {
    const feeds = [
      { items: [row('pay-1', 'customer_payment', '2026-12-16T10:00:00Z'), row('job-1', 'service', '2026-12-16T09:00:00Z')] },
      { items: [row('pay-1', 'customer_payment', '2026-12-16T10:00:00Z'), row('sup-1', 'supplier_payment', '2026-12-16T11:00:00Z')] },
    ];
    expect(mergeActivity(feeds, 'all').map((item) => item.id)).toEqual(['sup-1', 'pay-1', 'job-1']);
    expect(mergeActivity(feeds, 'service').map((item) => item.id)).toEqual(['job-1']);
  });
});

describe('opening a row on the phone', () => {
  it('maps PC routes to phone screens, and opens nothing for unknown routes', () => {
    expect(phoneHref('/customers/c1')).toBe('/(tabs)/sell/customer/c1');
    expect(phoneHref('/suppliers/s1')).toBe('/(tabs)/suppliers/detail/s1');
    expect(phoneHref('/service/j1')).toBe('/(tabs)/home/repair/j1');
    expect(phoneHref('/inventory/transfers/t1')).toBe('/(tabs)/stock/transfer/t1');
    expect(phoneHref('/print-requests')).toBe('/(tabs)/home/print-requests');
    expect(phoneHref(null, 'ACTION_FAILED', 'phone_action', 'a1')).toBe('/(tabs)/suppliers/pending-bills');
    // A refused payment carries the PC's ledger route; the phone has no such screen, so it opens its own Sent list.
    expect(phoneHref('/ledger?view=payments', 'ACTION_REFUSED', 'phone_action', 'a4')).toBe('/(tabs)/suppliers/pending-bills');
    // 2.10.2: a payment the PC received names its customer and opens that customer's profile.
    expect(phoneHref('/customers/c9', 'ACTION_APPLIED', 'phone_action', 'a2')).toBe('/(tabs)/sell/customer/c9');
    expect(phoneHref('/customers/c9', 'PAYMENT_RECORDED', 'customer', 'c9')).toBe('/(tabs)/sell/customer/c9');
    expect(phoneHref('/settings/users', 'ACTION_APPLIED', 'phone_action', 'a3')).toBe('/(tabs)/suppliers/pending-bills');
    expect(phoneHref('/sales-orders/o1', 'RETURN_APPROVED', 'sales_return_request', 'r1')).toBe('/(tabs)/home/return/r1?kind=request');
    expect(phoneHref('/settings/users')).toBeNull();
  });

  it('says how long ago', () => {
    expect(timeAgo('2026-12-16T11:59:40Z', NOW)).toBe('just now');
    expect(timeAgo('2026-12-16T11:30:00Z', NOW)).toBe('30 min ago');
    expect(timeAgo('2026-12-15T12:00:00Z', NOW)).toBe('yesterday');
  });
});
