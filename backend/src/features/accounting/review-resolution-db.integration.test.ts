import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { captureAccountingTransaction, rebuildReviewEvent, sweepUncoveredChanges } from './capture-transaction';
import { completeness, eventDetail, openingPreview, type EventStatus } from './opening.service';
import { closePeriod } from './period-close.service';
import { acceptNoLedgerEffect, previewRebuild, rebuildAsShown } from './review-resolution';

type Tx = Prisma.TransactionClient;
async function leftover(tx: Tx, sourceType: string, sourceId: string, before: object, after: object, businessDate: string) {
  const transactionId = `t${randomUUID().replace(/-/g, '').slice(0, 30)}`;
  await tx.accountingSourceChange.create({ data: { transactionId, sourceType, sourceId, operation: 'UPDATE', before, after, businessDate: new Date(`${businessDate}T00:00:00Z`) } as never });
  return transactionId;
}
async function snapshot(tx: Tx, table: string, id: string) {
  return (await tx.$queryRawUnsafe<Array<{ row: object }>>(`SELECT accounting_decimal_snapshot(to_jsonb(t),$2::regclass) AS row FROM "${table}" t WHERE id=$1::uuid`, id, table))[0].row;
}
async function booksFrom2032(tx: Tx, homeBranchId: string) {
  await tx.$executeRaw`UPDATE accounting_settings SET "startDate"='2032-01-01', "homeBranchId"=${homeBranchId}::uuid,
    "enabledAt"=CASE WHEN "openingEntryId" IS NULL THEN NULL ELSE COALESCE((SELECT max("capturedAt") FROM accounting_events),'1970-01-01'::timestamp) END WHERE id=1`;
}
/** A debt of 60, captured and posted, plus a leftover change that disagrees with the live row. */
async function reviewedDebt(tx: Tx, f: { actorId: string; branchId: string }, leftoverAmount: string) {
  await booksFrom2032(tx, f.branchId);
  const customer = await tx.customer.create({ data: { branchId: f.branchId, name: `Review ${randomUUID()}`, phone: randomUUID(), createdBy: f.actorId } });
  const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Reviewed', originalAmount: '60', baseOriginalAmount: '60', recognitionDate: new Date('2032-02-10'), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
  await captureAccountingTransaction(tx);
  const before = await snapshot(tx, 'debts', debt.id);
  return { customer, debt, before, left: () => leftover(tx, 'debts', debt.id, before, { ...before, originalAmount: leftoverAmount, baseOriginalAmount: leftoverAmount }, '2032-02-10') };
}
const reviewEvent = async (tx: Tx, sourceId: string) =>
  (await tx.accountingEvent.findMany({ where: { sourceId }, orderBy: { sourceRevision: 'asc' } })).find(row => (row.snapshot as { diagnostics?: string[] }).diagnostics?.length)!;
const receivable = async (tx: Tx, customerId: string) =>
  (await tx.journalLine.findMany({ where: { customerId, account: { code: '411111' } } })).reduce((sum, line) => sum + (line.side === 'DEBIT' ? 1 : -1) * Number(line.amountUsd), 0);
/** The database decides each status; the row itself, read in full, must agree. */
async function expectSameStatuses(tx: Tx) {
  const all = await completeness(tx, { pageSize: 500 });
  for (const status of Object.keys(all.counts) as EventStatus[]) {
    const some = await completeness(tx, { status, pageSize: 500 });
    expect(some.total).toBe(all.counts[status]);
    expect(some.rows.filter(row => row.status !== status)).toEqual([]);
    expect(some.rows).toHaveLength(Math.min(500, some.total));
  }
  return all.counts;
}
const postedLines = (tx: Tx) => tx.$queryRaw<Array<{ hash: string }>>`SELECT md5(string_agg(l::text, '|' ORDER BY l.id))::text AS hash FROM journal_lines l`;

describe.runIf(accountingDbEnabled)('resolving events that need review', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-02-20T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('accepts a zero-position event with a reason, posts nothing, and lets the month close', async () => {
    await withAccountingFixture(async (tx, f) => {
      const { debt, left } = await reviewedDebt(tx, f, '90.00');
      // The live row is still 60, not the 90 the leftover recorded: kept for review.
      await sweepUncoveredChanges(tx, { transactionId: await left() });
      const event = await reviewEvent(tx, debt.id);
      expect((await completeness(tx)).counts.NEEDS_REVIEW).toBeGreaterThanOrEqual(1);
      expect((await openingPreview(tx, '2032-01-01')).blockers.map(item => item.code)).toContain('EVENTS_NEED_REVIEW');
      vi.setSystemTime(new Date('2032-03-15T10:00:00Z'));
      await closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 });
      await expect(closePeriod(tx, { userId: f.actorId, year: 2032, month: 2 })).rejects.toThrow(/review/);

      // The review page reads this one event and what it would have moved.
      const shown = await eventDetail(tx, event.id);
      expect(shown).toMatchObject({ status: 'NEEDS_REVIEW', positionChanged: false, effect: [] });
      await expect(eventDetail(tx, randomUUID())).rejects.toThrow(/not found/);
      const lines = await postedLines(tx);
      const journals = await tx.journalEntry.count();
      const accepted = await acceptNoLedgerEffect(tx, { eventId: event.id, userId: f.actorId, reason: 'Leftover from an old repair; the debt was never 90' });
      expect(accepted).toMatchObject({ action: 'ACCEPTED_NO_EFFECT', positionChanged: false });
      expect([await postedLines(tx), await tx.journalEntry.count()]).toEqual([lines, journals]);

      const day = await completeness(tx, { from: '2032-02-20', to: '2032-02-20', pageSize: 500 });
      expect(day.rows.find(row => row.eventId === event.id)).toMatchObject({ status: 'RESOLVED',
        resolution: { action: 'ACCEPTED_NO_EFFECT', reason: 'Leftover from an old repair; the debt was never 90', userId: f.actorId } });
      expect(day.counts.NEEDS_REVIEW).toBe(0);
      expect((await openingPreview(tx, '2032-01-01')).blockers.map(item => item.code)).not.toContain('EVENTS_NEED_REVIEW');
      await expect(acceptNoLedgerEffect(tx, { eventId: event.id, userId: f.actorId, reason: 'again' })).rejects.toThrow(/unresolved/);
      expect((await closePeriod(tx, { userId: f.actorId, year: 2032, month: 2 })).status).toBe('CLOSED');
    }, true);
  }, 30_000);

  it('accepts with no typed note and keeps the automatic sentence', async () => {
    await withAccountingFixture(async (tx, f) => {
      const { debt, left } = await reviewedDebt(tx, f, '90.00');
      await sweepUncoveredChanges(tx, { transactionId: await left() });
      const event = await reviewEvent(tx, debt.id);
      await acceptNoLedgerEffect(tx, { eventId: event.id, userId: f.actorId });
      expect((await eventDetail(tx, event.id)).resolution).toMatchObject({ action: 'ACCEPTED_NO_EFFECT', reason: 'Accepted with no ledger effect' });
    }, true);
  }, 30_000);

  it('rebuilds a moved-on event from the current source and posts it without editing posted entries', async () => {
    await withAccountingFixture(async (tx, f) => {
      const { customer, debt, left } = await reviewedDebt(tx, f, '80.00');
      expect(await receivable(tx, customer.id)).toBeCloseTo(60, 2);
      // The app's later edit (90) is in this transaction; an older leftover still says 80.
      await tx.$executeRaw`UPDATE debts SET "originalAmount"=90, "baseOriginalAmount"=90 WHERE id=${debt.id}::uuid`;
      const current = (await tx.$queryRaw<Array<{ id: string }>>`SELECT txid_current()::text AS id`)[0].id;
      await sweepUncoveredChanges(tx, { transactionId: await left() });
      const event = await reviewEvent(tx, debt.id);
      expect(await tx.journalEntry.count({ where: { eventId: event.id } })).toBe(0);

      // It changes the position, so accepting it needs an explicit confirmation.
      await expect(acceptNoLedgerEffect(tx, { eventId: event.id, userId: f.actorId, reason: 'no' })).rejects.toThrow(/confirm/);

      // The page shows what the rebuild would post, and showing it saves nothing.
      const count = async () => [await tx.journalEntry.count(), await tx.accountingEvent.count(), await tx.accountingEventResolution.count()];
      const untouched = await count();
      const shown = await previewRebuild(tx, { eventId: event.id, userId: f.actorId });
      expect(shown).toMatchObject({ possible: true, status: 'POSTED' });
      if (!shown.possible) throw new Error(shown.message);
      expect(shown.effect.find(line => line.code === '411111')).toMatchObject({ side: 'DEBIT', amountUsd: '30.00' });
      expect(await count()).toEqual(untouched);
      expect((await expectSameStatuses(tx)).NEEDS_REVIEW).toBeGreaterThanOrEqual(1);
      await tx.$executeRawUnsafe('SAVEPOINT stale_figures');
      await expect(rebuildAsShown(tx, { eventId: event.id, userId: f.actorId, expected: '0'.repeat(64) })).rejects.toThrow(/changed since this page was opened/);
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT stale_figures');

      const lines = await postedLines(tx);
      const before = await tx.journalLine.findMany({ orderBy: { id: 'asc' } });
      const rebuilt = await rebuildAsShown(tx, { eventId: event.id, userId: f.actorId, expected: shown.hash });
      await expectSameStatuses(tx);
      expect(rebuilt.status).toBe('POSTED');
      expect(await receivable(tx, customer.id)).toBeCloseTo(90, 2);
      // Every line that existed before is unchanged; the rebuild only added a reversal and a new entry.
      const after = await tx.journalLine.findMany({ where: { id: { in: before.map(line => line.id) } }, orderBy: { id: 'asc' } });
      expect(after).toEqual(before);
      expect(await postedLines(tx)).not.toEqual(lines);
      await expect(rebuildReviewEvent(tx, { eventId: event.id, userId: f.actorId })).rejects.toThrow(/unresolved/);

      const day = await completeness(tx, { from: '2032-02-20', to: '2032-02-20', pageSize: 500 });
      expect(day.rows.find(row => row.eventId === event.id)).toMatchObject({ status: 'RESOLVED', resolution: { action: 'REBUILT', newEventId: rebuilt.newEventId } });
      expect(day.rows.find(row => row.eventId === rebuilt.newEventId)?.status).toBe('POSTED');

      await sweepUncoveredChanges(tx, { transactionId: current });
      expect(await receivable(tx, customer.id)).toBeCloseTo(90, 2);
      vi.setSystemTime(new Date('2032-03-15T10:00:00Z'));
      await closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 });
      expect((await closePeriod(tx, { userId: f.actorId, year: 2032, month: 2 })).status).toBe('CLOSED');
    }, true);
  }, 30_000);

  it('refuses to rebuild a source that still cannot be built, and saves nothing', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx, f.branchId);
      const product = await tx.product.create({ data: { name: `Review ${randomUUID()}`, sku: `RV-${randomUUID()}`, model: 'RV', createdById: f.actorId } as never });
      await captureAccountingTransaction(tx);
      // A stock value written without a stock cost source cannot be valued.
      await tx.$executeRaw`UPDATE products SET "inventoryValueUsd"=55 WHERE id=${product.id}::uuid`;
      await sweepUncoveredChanges(tx, { transactionId: (await tx.$queryRaw<Array<{ id: string }>>`SELECT txid_current()::text AS id`)[0].id });
      const event = await reviewEvent(tx, product.id);
      const events = await tx.accountingEvent.count();
      expect(await previewRebuild(tx, { eventId: event.id, userId: f.actorId })).toMatchObject({ possible: false, message: expect.stringMatching(/still needs review|cannot be rebuilt/) });
      await tx.$executeRawUnsafe('SAVEPOINT rebuild_attempt');
      await expect(rebuildReviewEvent(tx, { eventId: event.id, userId: f.actorId })).rejects.toThrow(/still needs review|cannot be rebuilt/);
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT rebuild_attempt');
      expect([await tx.accountingEvent.count(), await tx.accountingEventResolution.count({ where: { eventId: event.id } })]).toEqual([events, 0]);
    }, true);
  }, 30_000);
});
