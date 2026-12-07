import { describe, expect, it } from 'vitest';
import { deriveFollowUp, resolvePromise } from './collections.domain';

const promise = { createdAt: new Date('2026-12-01T10:00:00Z'), promisedDate: '2026-12-15', promisedAmount: '100.00' };
const payment = (date: string, baseAmount = '100.00', voidedAt: Date | null = null) => ({ paymentDate: date, baseAmount, voidedAt });
describe('automatic Promise to Pay resolution', () => {
  it.each([
    ['early', [payment('2026-12-03')], '2026-12-04', 'KEPT', '100.00'],
    ['on date', [payment('2026-12-15')], '2026-12-15', 'KEPT', '100.00'],
    ['partial', [payment('2026-12-03', '40.10')], '2026-12-16', 'PARTLY_KEPT', '40.10'],
    ['broken', [], '2026-12-16', 'BROKEN', '0.00'],
    ['voided before due', [payment('2026-12-03', '100.00', new Date())], '2026-12-04', 'OPEN', '0.00'],
    ['voided after due', [payment('2026-12-03', '100.00', new Date())], '2026-12-16', 'BROKEN', '0.00'],
    ['outside window', [payment('2026-11-30'), payment('2026-12-16')], '2026-12-16', 'BROKEN', '0.00'],
    ['future dated', [payment('2026-12-15')], '2026-12-04', 'OPEN', '0.00'],
    ['USD base of LBP', [{ ...payment('2026-12-03', '100.00'), currency: 'LBP', totalAmount: '8950000.00' }], '2026-12-04', 'KEPT', '100.00'],
  ])('%s', (_name, payments, today, status, paidTowardAmount) => {
    expect(resolvePromise(promise, payments as ReturnType<typeof payment>[], today as string)).toEqual({ status, paidTowardAmount });
  });
});

const today = '2026-12-05';
const item = { outstanding: '100.00', overdueAmount: '40.00', nextDueDate: '2026-12-07', obligationCreatedOn: '2026-11-01' };
const contact = (outcome: string, date: string) => ({ outcome, businessDate: date, contactedAt: `${date}T10:00:00Z`, callBackOn: null });
describe('automatic contact worklist', () => {
  it.each([
    [[], [{ ...promise, promisedDate: today, status: 'OPEN' }], 'Promise due today'],
    [[], [{ ...promise, promisedDate: '2026-12-02', resolvedOn: '2026-12-03', status: 'BROKEN' }], 'Broke a promise'],
    [[{ ...contact('CALL_BACK', '2026-12-04'), callBackOn: today }], [], 'Call back due'],
    [[contact('NO_ANSWER', '2026-12-03')], [], 'No answer retry'],
    [[], [], 'Overdue'],
  ])('selects %s', (contacts, promises, reason) => {
    expect(deriveFollowUp(item, contacts, promises, today).followUpReason).toBe(reason);
  });
  it('selects due soon for a current balance that has not been reminded', () => {
    expect(deriveFollowUp({ ...item, overdueAmount: '0.00' }, [], [], today).followUpReason).toBe('Due soon');
    expect(deriveFollowUp({ ...item, overdueAmount: '0.00' }, [contact('REMINDED', '2026-12-01')], [], today).followUpReason).toBeNull();
  });
  it('prioritizes a due promise over overdue and excludes future promises and disputes', () => {
    expect(deriveFollowUp(item, [], [{ ...promise, promisedDate: today, status: 'OPEN' }], today).followUpReason).toBe('Promise due today');
    expect(deriveFollowUp(item, [], [{ ...promise, status: 'OPEN' }], today).followUpReason).toBeNull();
    expect(deriveFollowUp(item, [contact('DISPUTED', '2026-12-01')], [], today).followUpReason).toBeNull();
    expect(deriveFollowUp(item, [contact('DISPUTED', '2026-12-02')], [{ ...promise, status: 'OPEN' }], today).followUpLabel).toBe('Disputed');
    expect(deriveFollowUp({ ...item, outstanding: '0.00' }, [], [], today).followUpReason).toBeNull();
  });
  it('marks three unanswered contacts unreachable, resetting after an answer or a new month', () => {
    const misses = ['01', '02', '03'].map(day => contact('NO_ANSWER', `2026-12-${day}`));
    expect(deriveFollowUp(item, misses, [], today).followUpLabel).toBe('Unreachable');
    expect(deriveFollowUp(item, [...misses, contact('REMINDED', '2026-12-04')], [], today).followUpLabel).toBe('Reminded · 2026-12-04');
    // A new month resets Unreachable, but last month's misses must not read as "Not contacted".
    expect(deriveFollowUp(item, misses, [], '2027-01-01').followUpLabel).toBe('No answer · 2026-12-03');
  });
  it('scores only resolved promises in the last twelve months', () => {
    const state = deriveFollowUp(item, [], [
      { ...promise, status: 'KEPT', resolvedOn: '2026-12-04' },
      { ...promise, status: 'BROKEN', resolvedOn: '2026-12-03' },
      { ...promise, status: 'OPEN' },
      { ...promise, status: 'KEPT', resolvedOn: '2025-01-01' },
    ], today);
    expect(state.promiseScore).toEqual({ kept: 1, total: 2 });
  });
  it('uses the creation business date, including a timestamp near UTC midnight', () => {
    expect(resolvePromise({ ...promise, createdAt: new Date('2026-12-01T22:30:00Z') }, [payment('2026-12-01')], '2026-12-05')).toEqual({ status: 'OPEN', paidTowardAmount: '0.00' });
  });
  it('keeps the higher priority broken-promise reason until a later contact', () => {
    const broken = [{ ...promise, status: 'BROKEN', promisedDate: '2026-12-01', resolvedOn: '2026-12-02' }];
    expect(deriveFollowUp(item, [contact('NO_ANSWER', '2026-12-01')], broken, today).followUpReason).toBe('Broke a promise');
    expect(deriveFollowUp(item, [{ ...contact('CALL_BACK', '2026-12-03'), callBackOn: today }], broken, today).followUpReason).toBe('Call back due');
  });
  it('recognizes due-soon obligations alongside an older overdue obligation', () => {
    expect(deriveFollowUp({ ...item, nextDueDate: '2026-11-01', followUpDueDate: '2026-12-07' }, [], [], today).matches.dueSoon).toBe(true);
  });
});
