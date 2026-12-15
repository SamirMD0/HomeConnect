import type { SyncWorkerState } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expireVouchers, type VoucherExpiryDependencies } from './voucher-expiry';

const DAY = 86400000;
const now = new Date('2027-03-01T10:00:00Z');
const cutoff = new Date(now.getTime() - 30 * DAY);
const relay = { request: vi.fn() };
const deps = { now: () => now, page: vi.fn(), save: vi.fn() };
let state: SyncWorkerState;
const voucher = (n: number, owner = 'owner-a') => ({ id: `v-${String(n).padStart(4, '0')}`, branchId: 'branch', createdById: owner });
const run = (deadline = Infinity) => expireVouchers(state, relay, deadline, deps as unknown as VoucherExpiryDependencies);
const sent = () => relay.request.mock.calls.flatMap(([, body]) => body.records);

beforeEach(() => {
  vi.resetAllMocks();
  state = { userRecordsSupported: true, voucherExpiryThrough: null, lastPushedSeq: '42' } as unknown as SyncWorkerState;
  deps.page.mockResolvedValue([]);
});

describe('daily expiry of vouchers older than 30 days', () => {
  it('sends a delete owned by each voucher\'s creator, then remembers the sweep', async () => {
    deps.page.mockResolvedValueOnce([voucher(1), voucher(2, 'owner-b')]);
    await run();
    expect(deps.page).toHaveBeenCalledWith(new Date(cutoff.getTime() - 30 * DAY), cutoff, '', 500);
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [
      { entity: 'treasury_voucher', id: 'v-0001', branchId: 'branch', minRole: null, userId: 'owner-a', op: 'delete' },
      { entity: 'treasury_voucher', id: 'v-0002', branchId: 'branch', minRole: null, userId: 'owner-b', op: 'delete' },
    ] });
    expect(deps.save).toHaveBeenCalledWith({ voucherExpiryThrough: cutoff });
  });

  it('runs at most once a day and then sweeps only what crossed the line since', async () => {
    state.voucherExpiryThrough = new Date(cutoff.getTime() - DAY + 60000);
    await run();
    expect(deps.page).not.toHaveBeenCalled();
    state.voucherExpiryThrough = new Date(cutoff.getTime() - DAY);
    await run();
    expect(deps.page).toHaveBeenCalledWith(state.voucherExpiryThrough, cutoff, '', 500);
    expect(relay.request).not.toHaveBeenCalled();
    expect(deps.save).toHaveBeenCalledWith({ voucherExpiryThrough: cutoff });
  });

  it('pages through a large day', async () => {
    deps.page.mockResolvedValueOnce(Array.from({ length: 500 }, (_, i) => voucher(i))).mockResolvedValueOnce([voucher(900)]);
    await run();
    expect(deps.page.mock.calls.map(([, , after]) => after)).toEqual(['', 'v-0499']);
    expect(sent()).toHaveLength(501);
  });

  it('sends nothing while the relay cannot keep user records apart', async () => {
    state.userRecordsSupported = false;
    await run();
    expect(deps.page).not.toHaveBeenCalled();
    expect(relay.request).not.toHaveBeenCalled();
  });

  it('does not remember a sweep cut short by the cycle deadline', async () => {
    await run(Date.now() - 1);
    expect(deps.save).not.toHaveBeenCalled();
  });
});
