import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { AccountingService } from './accounting.service';
import { captureAccountingTransaction, sweepUncoveredChanges } from './capture-transaction';
import { completeness, openingPreview } from './opening.service';
import { closePeriod } from './period-close.service';

type Tx = Prisma.TransactionClient;
const txid = async (tx: Tx) => (await tx.$queryRaw<Array<{ id: string }>>`SELECT txid_current()::text AS id`)[0].id;
const uncoveredIn = (tx: Tx, transactionId: string) => tx.accountingSourceChange.findMany({ where: { transactionId, coveredBy: null } });
async function newProduct(tx: Tx, actorId: string) {
  return tx.product.create({ data: { name: `Capture path ${randomUUID()}`, sku: `CP-${randomUUID()}`, model: 'CP', createdById: actorId } as never });
}
/**
 * What a data migration, a maintenance repair or a manual SQL edit leaves
 * behind: the trigger's raw change, in a transaction that never ran capture.
 * The date is controlled so the rows fall inside these 2032 books.
 */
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

// Each test sweeps and previews the books on the shared database: allow for a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe.runIf(accountingDbEnabled)('changes written outside money transactions', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-03-15T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('covers in-app non-money edits at once as no monetary effect, also after the opening', async () => {
    await withAccountingFixture(async (tx, f) => {
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Phone edit', phone: randomUUID(), createdBy: f.actorId } });
      const product = await newProduct(tx, f.actorId);
      await captureAccountingTransaction(tx);
      await tx.customer.update({ where: { id: customer.id }, data: { phone: randomUUID(), address: 'New address' } });
      await tx.product.update({ where: { id: product.id }, data: { name: 'Renamed', brand: 'Relabelled' } as never });
      await captureAccountingTransaction(tx);
      expect(await uncoveredIn(tx, await txid(tx))).toEqual([]);
      const events = await tx.accountingEvent.findMany({ where: { changes: { some: { change: { sourceId: { in: [customer.id, product.id] } } } } }, include: { journals: true } });
      expect(events.length).toBeGreaterThan(0);
      expect(events.flatMap(event => event.journals)).toEqual([]);
      expect(events.every(event => (event.snapshot as { diagnostics?: string[] }).diagnostics?.length ?? 0) ? 'review' : 'clean').toBe('clean');
    }, true);
  });

  it('sweeps SQL written outside capture: no-effect edits are covered, money edits post, unreadable ones wait for review', async () => {
    vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));
    await withAccountingFixture(async (tx, f) => {
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Repair customer', phone: randomUUID(), createdBy: f.actorId } });
      const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Repaired obligation', originalAmount: '100', baseOriginalAmount: '100', recognitionDate: new Date('2027-01-10'), dueDate: new Date('2027-06-01'), createdById: f.actorId } });
      const product = await newProduct(tx, f.actorId);
      await captureAccountingTransaction(tx);
      const current = await txid(tx);
      expect(await uncoveredIn(tx, current)).toEqual([]);

      // A repair or data migration writes plain SQL: the triggers record it, nothing captures it.
      await tx.$executeRaw`UPDATE customers SET phone=${randomUUID()} WHERE id=${customer.id}::uuid`;
      await tx.$executeRaw`UPDATE products SET name='Bulk renamed' WHERE id=${product.id}::uuid`;
      await tx.$executeRaw`UPDATE debts SET "originalAmount"=130, "baseOriginalAmount"=130 WHERE id=${debt.id}::uuid`;
      expect((await uncoveredIn(tx, current)).map(row => row.sourceType).sort()).toEqual(['customers', 'debts', 'products']);

      const swept = await sweepUncoveredChanges(tx, { transactionId: current });
      expect(swept).toMatchObject({ transactions: 1, changes: 3, remaining: 0, failures: [] });
      // The money edit is not missed: the receivable now carries 130.
      const lines = await tx.journalLine.findMany({ where: { customerId: customer.id, account: { code: '411111' } } });
      const net = lines.reduce((sum, line) => sum + (line.side === 'DEBIT' ? 1 : -1) * Number(line.amountUsd), 0);
      expect(net).toBeCloseTo(130, 2);

      // A stock value written without a stock cost source cannot be valued: it is kept
      // as a review item (never silently dropped), even after the opening.
      await tx.$executeRaw`UPDATE products SET "inventoryValueUsd"=55 WHERE id=${product.id}::uuid`;
      const review = await sweepUncoveredChanges(tx, { transactionId: current });
      expect(review).toMatchObject({ remaining: 0, failures: [] });
      const event = await tx.accountingEvent.findFirstOrThrow({ where: { sourceType: 'PRODUCT_VALUE', sourceId: product.id }, orderBy: { capturedAt: 'desc' } });
      expect((event.snapshot as { diagnostics?: string[] }).diagnostics?.join(' ')).toMatch(/without a saved stock cost source/);
    }, true);
  });

  it('never undoes a later capture with an older snapshot', async () => {
    vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));
    await withAccountingFixture(async (tx, f) => {
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Order customer', phone: randomUUID(), createdBy: f.actorId } });
      const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Later edited', originalAmount: '100', baseOriginalAmount: '100', recognitionDate: new Date('2027-01-10'), dueDate: new Date('2027-06-01'), createdById: f.actorId } });
      await captureAccountingTransaction(tx);
      const stale = await snapshot(tx, 'debts', debt.id);
      // An older leftover saw the debt at 100 → 80; the app has since captured 150.
      const old = await leftover(tx, 'debts', debt.id, stale, { ...stale, originalAmount: '80', baseOriginalAmount: '80' }, '2027-01-12');
      await tx.debt.update({ where: { id: debt.id }, data: { originalAmount: '150', baseOriginalAmount: '150' } });
      await captureAccountingTransaction(tx);
      await sweepUncoveredChanges(tx, { transactionId: old });
      const lines = await tx.journalLine.findMany({ where: { customerId: customer.id, account: { code: '411111' } } });
      expect(lines.reduce((sum, line) => sum + (line.side === 'DEBIT' ? 1 : -1) * Number(line.amountUsd), 0)).toBeCloseTo(150, 2);
    }, true);
  });

  it('a non-money leftover blocks nothing once swept: opening preview and completeness', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx, f.branchId);
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Migration customer', phone: randomUUID(), createdBy: f.actorId } });
      await captureAccountingTransaction(tx);
      const row = await snapshot(tx, 'customers', customer.id);
      const left = await leftover(tx, 'customers', customer.id, row, { ...row, phone: 'changed by a data migration' }, '2032-02-10');

      expect((await openingPreview(tx, '2032-01-01')).blockers.map(item => item.code)).toContain('UNCAPTURED_CHANGES');
      expect((await completeness(tx)).uncapturedChanges).toEqual([{ sourceType: 'customers', count: 1 }]);

      expect(await sweepUncoveredChanges(tx, { transactionId: left })).toMatchObject({ transactions: 1, changes: 1, remaining: 0, failures: [] });
      expect((await openingPreview(tx, '2032-01-01')).blockers.map(item => item.code)).not.toContain('UNCAPTURED_CHANGES');
      const check = await completeness(tx);
      expect(check.uncapturedChanges).toEqual([]);
      const covering = await tx.accountingEvent.findFirstOrThrow({ where: { changes: { some: { change: { transactionId: left } } } } });
      const day = covering.businessDate.toISOString().slice(0, 10);
      const listed = await completeness(tx, { from: day, to: day, pageSize: 500 });
      expect([covering.sourceType, listed.rows.find(item => item.eventId === covering.id)?.status]).toEqual(['NO_MONETARY_EFFECT', 'NO_MONETARY_EFFECT']);
    });
  });

  it('month close waits for unswept changes, then closes; a bad leftover never breaks later edits', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx, f.branchId);
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Close customer', phone: randomUUID(), createdBy: f.actorId } });
      const product = await newProduct(tx, f.actorId);
      await captureAccountingTransaction(tx);
      const row = await snapshot(tx, 'customers', customer.id);
      const left = await leftover(tx, 'customers', customer.id, row, { ...row, phone: 'edited outside the app' }, '2032-01-20');
      await expect(closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 })).rejects.toThrow(/no accounting event yet/);

      // A leftover that cannot be valued stays apart: the app's own edits keep working.
      const productRow = await snapshot(tx, 'products', product.id);
      await leftover(tx, 'products', product.id, productRow, { ...productRow, inventoryValueUsd: '99.000000' }, '2031-12-31');
      await tx.product.update({ where: { id: product.id }, data: { name: 'Edited after a bad leftover' } as never });
      await expect(captureAccountingTransaction(tx)).resolves.toBeUndefined();

      await sweepUncoveredChanges(tx, { transactionId: left });
      const closed = await closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 });
      expect(closed.status).toBe('CLOSED');
    }, true);
  });

  it('before the opening a capture error keeps the business write, is recorded and retried late', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx, f.branchId);
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Failed capture customer', phone: randomUUID(), createdBy: f.actorId } });
      const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Kept obligation', originalAmount: '75', baseOriginalAmount: '75', recognitionDate: new Date('2032-02-10'), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
      vi.spyOn(AccountingService, 'capture').mockRejectedValueOnce(new Error('Injected capture failure'));
      await expect(captureAccountingTransaction(tx)).resolves.toBeUndefined();
      vi.restoreAllMocks();

      // The sale-side write stays; only the capture rolled back.
      expect(await tx.debt.findUnique({ where: { id: debt.id } })).not.toBeNull();
      const current = await txid(tx);
      const [failure] = await tx.accountingCaptureFailure.findMany({ where: { transactionId: current } });
      const kept = (await uncoveredIn(tx, current)).length;
      expect(failure).toMatchObject({ changeCount: kept, message: 'Injected capture failure', resolvedAt: null });
      expect(kept).toBeGreaterThanOrEqual(2);
      const blocked = await openingPreview(tx, '2032-01-01');
      expect(blocked.blockers.map(item => item.code)).toEqual(expect.arrayContaining(['CAPTURE_FAILURES', 'UNCAPTURED_CHANGES']));
      expect((await completeness(tx)).captureFailures.count).toBe(1);

      // Retry capture: the rows did not move on, so it is rebuilt normally and flagged as late.
      expect(await sweepUncoveredChanges(tx, { transactionId: current })).toMatchObject({ transactions: 1, changes: kept, remaining: 0, failures: [] });
      expect((await tx.accountingCaptureFailure.findUniqueOrThrow({ where: { id: failure.id } })).resolvedAt).not.toBeNull();
      const event = await tx.accountingEvent.findFirstOrThrow({ where: { sourceId: debt.id } });
      expect(event.snapshot).toMatchObject({ recapturedLate: { failureId: failure.id } });
      expect((event.snapshot as { diagnostics?: string[] }).diagnostics ?? []).toEqual([]);
      const preview = await openingPreview(tx, '2032-01-01');
      expect(preview.blockers.map(item => item.code)).not.toContain('CAPTURE_FAILURES');
      expect(preview.recapturedLate).toEqual(expect.arrayContaining([expect.objectContaining({ eventId: event.id, failureId: failure.id, needsReview: false })]));
    });
  });

  it('a late re-capture of a row that moved on waits for review instead of posting', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx, f.branchId);
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Moved on customer', phone: randomUUID(), createdBy: f.actorId } });
      const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Moved on', originalAmount: '60', baseOriginalAmount: '60', recognitionDate: new Date('2032-02-10'), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
      await captureAccountingTransaction(tx);
      const before = await snapshot(tx, 'debts', debt.id);
      const left = await leftover(tx, 'debts', debt.id, before, { ...before, originalAmount: '90.00', baseOriginalAmount: '90.00' }, '2032-02-10');
      // The live row is still 60, not the 90 the leftover recorded.
      expect(await sweepUncoveredChanges(tx, { transactionId: left })).toMatchObject({ transactions: 1, failures: [] });
      const event = (await tx.accountingEvent.findMany({ where: { sourceId: debt.id } })).find(row => (row.snapshot as { recapturedLate?: unknown }).recapturedLate)!;
      expect((event.snapshot as { recapturedLate: unknown }).recapturedLate).toEqual({ failureId: null });
      expect((event.snapshot as { diagnostics: string[] }).diagnostics.join(' ')).toMatch(/Re-captured late/);
      expect(await tx.journalEntry.count({ where: { eventId: event.id } })).toBe(0);
    });
  });

  it('after the opening a capture error still rolls the business write back', async () => {
    await withAccountingFixture(async (tx, f) => {
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Fail hard customer', phone: randomUUID(), createdBy: f.actorId } });
      await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Fail hard', originalAmount: '40', baseOriginalAmount: '40', recognitionDate: new Date('2032-02-10'), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
      vi.spyOn(AccountingService, 'capture').mockRejectedValueOnce(new Error('Injected capture failure'));
      await expect(captureAccountingTransaction(tx)).rejects.toThrow('Injected capture failure');
    }, true);
  });
});
