import { Role, SalesReturnStockDisposition } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { describe, expect, it } from 'vitest';
import { returnApprovalReasons, type ReturnPolicyInput } from './return-policy';

const base: ReturnPolicyInput = {
  role: Role.ACCOUNTANT, returnDate: '2026-12-03', deliveredOn: '2026-12-01', windowExpired: false,
  dispositions: [SalesReturnStockDisposition.SELLABLE],
  baseTotal: new Decimal(200), basePostedToday: new Decimal(300), returnLimit: new Decimal(200), dailyLimit: new Decimal(500),
};
const reasons = (overrides: Partial<ReturnPolicyInput> = {}) => returnApprovalReasons({ ...base, ...overrides });

describe('returns policy', () => {
  it('lets an accountant post on day 2, exactly at both limits', () => expect(reasons()).toEqual([]));
  it('needs approval from day 3, which starts at midnight', () => expect(reasons({ returnDate: '2026-12-04' })).toEqual(['AFTER_TWO_DAYS']));
  it('counts calendar days across a month end', () => {
    expect(reasons({ deliveredOn: '2026-11-30', returnDate: '2026-12-02' })).toEqual([]);
    expect(reasons({ deliveredOn: '2026-11-30', returnDate: '2026-12-03' })).toEqual(['AFTER_TWO_DAYS']);
  });
  it('needs approval without a delivery date', () => expect(reasons({ deliveredOn: null })).toEqual(['NO_DELIVERY_DATE']));
  it.each([SalesReturnStockDisposition.DAMAGED, SalesReturnStockDisposition.QUARANTINE])('always needs approval for a %s line', (disposition) =>
    expect(reasons({ dispositions: [SalesReturnStockDisposition.SELLABLE, disposition] })).toEqual(['DAMAGED_OR_QUARANTINE']));
  it('applies the per-return and the daily limit', () => {
    expect(reasons({ baseTotal: new Decimal('200.01'), basePostedToday: new Decimal(0) })).toEqual(['OVER_RETURN_LIMIT']);
    expect(reasons({ basePostedToday: new Decimal('300.01') })).toEqual(['OVER_DAILY_LIMIT']);
  });
  it('needs approval after the return window', () => expect(reasons({ windowExpired: true })).toEqual(['WINDOW_EXPIRED']));
  it('never lets an employee post, and always lets an admin', () => {
    expect(reasons({ role: Role.EMPLOYEE })).toEqual(['EMPLOYEE']);
    expect(reasons({ role: Role.ADMIN, deliveredOn: null, windowExpired: true, baseTotal: new Decimal(9999) })).toEqual([]);
  });
});
