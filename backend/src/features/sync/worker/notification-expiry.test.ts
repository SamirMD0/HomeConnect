import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../lib/prisma', () => ({ prisma: {} }));
import { expireNotifications, type NotificationExpiryDependencies } from './notification-expiry';

const now = new Date('2026-12-20T10:00:00Z');
const state = (through: Date | null, userRecordsSupported = true) => ({ notificationExpiryThrough: through, userRecordsSupported, lastPushedSeq: '42' }) as never;
const deps = (rows: { id: string; userId: string }[]) => ({ now: () => now, page: vi.fn().mockResolvedValue(rows), save: vi.fn() }) as unknown as NotificationExpiryDependencies & { page: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };

describe('notification expiry', () => {
  it('only records the cutoff on its first run', async () => {
    const d = deps([]); const request = vi.fn();
    await expireNotifications(state(null), { request }, Date.now() + 10000, d);
    expect(d.save).toHaveBeenCalledWith({ notificationExpiryThrough: new Date('2026-12-06T10:00:00Z') });
    expect(request).not.toHaveBeenCalled();
  });
  it('deletes the notifications that crossed 14 days, once a day, for their owner only', async () => {
    const d = deps([{ id: 'n1', userId: 'u1' }]); const request = vi.fn();
    await expireNotifications(state(new Date('2026-12-05T10:00:00Z')), { request }, Date.now() + 10000, d);
    expect(request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [{ entity: 'notification', id: 'n1', branchId: null, minRole: null, userId: 'u1', op: 'delete' }] });
    expect(d.save).toHaveBeenCalledWith({ notificationExpiryThrough: new Date('2026-12-06T10:00:00Z') });
    const again = deps([]);
    await expireNotifications(state(new Date('2026-12-06T09:00:00Z')), { request }, Date.now() + 10000, again);
    expect(again.page).not.toHaveBeenCalled();
  });
  it('does nothing on a relay that never received them', async () => {
    const d = deps([]); const request = vi.fn();
    await expireNotifications(state(null, false), { request }, Date.now() + 10000, d);
    expect(d.save).not.toHaveBeenCalled();
  });
});
