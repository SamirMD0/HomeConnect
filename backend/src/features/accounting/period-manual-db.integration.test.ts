import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense } from '../treasury/expenses';
import { captureAccountingTransaction } from './capture-transaction';
import { ledgerAccountId } from './chart-seed';
import { createManualJournal, reverseManualJournal } from './manual-journals';
import { closePeriod, listPeriods, periodDetail, reopenPeriod } from './period-close.service';
import { journalEntryDetail } from './reports.service';

// Books start in 2032 so events other suites left in the shared test database
// count as absorbed in the fixture's opening.
async function booksFrom2032(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`UPDATE accounting_settings SET "startDate"='2032-01-01', "enabledAt"=COALESCE((SELECT max("capturedAt") FROM accounting_events),'1970-01-01'::timestamp) WHERE id=1`;
}

describe.runIf(accountingDbEnabled)('month close and manual journals', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-03-15T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('closes ended months, moves later postings forward and reopens with a note kept in the history', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx);
      const capital = await tx.expenseCategory.create({ data: { nameEn: 'Capital', nameAr: 'رأس المال', kind: 'CAPITAL_IN' } });
      await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: capital.id, businessDate: '2032-01-05', amount: '20', currency: 'USD', note: 'Capital / رأس المال', requestId: randomUUID() });
      await captureAccountingTransaction(tx);
      await expect(closePeriod(tx, { userId: f.actorId, year: 2032, month: 3 })).rejects.toThrow(/after it ends/);
      await expect(closePeriod(tx, { userId: f.actorId, year: 2031, month: 12 })).rejects.toThrow(/before the accounting start/);
      const closed = await closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 });
      expect([closed.status, closed.closedById]).toEqual(['CLOSED', f.actorId]);
      await expect(closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 })).rejects.toThrow(/already closed/);

      // A January source saved after the close posts on the first open day after it (R13).
      const category = await tx.expenseCategory.create({ data: { nameEn: 'Expense', nameAr: 'مصروف', kind: 'EXPENSE' } });
      const expense = await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: category.id, businessDate: '2032-01-20', amount: '7', currency: 'USD', note: 'Late bill / فاتورة متأخرة', requestId: randomUUID() });
      await captureAccountingTransaction(tx);
      const moved = await tx.journalEntry.findFirstOrThrow({ where: { sourceType: 'EXPENSE', sourceId: expense.id } });
      expect(moved.entryDate.toISOString().slice(0, 10)).toBe('2032-02-01');

      await reopenPeriod(tx, { userId: f.actorId, year: 2032, month: 1, reason: 'Supplier bill found / فاتورة مورد' });
      await expect(reopenPeriod(tx, { userId: f.actorId, year: 2032, month: 1, reason: 'again' })).rejects.toThrow(/already open/);
      const list = await listPeriods(tx);
      const january = list.periods.find(row => row.year === 2032 && row.month === 1)!;
      expect(january.status).toBe('OPEN');
      expect(january.history.map(item => [item.action, item.reason])).toEqual([['CLOSE', null], ['REOPEN', 'Supplier bill found / فاتورة مورد']]);
      expect(list.periods.map(row => row.from)).toEqual(['2032-03-01', '2032-02-01', '2032-01-01']);

      // The month page: what closing would lock, then a close and a reopen with no typed note.
      expect(await periodDetail(tx, { year: 2032, month: 1 })).toMatchObject({ status: 'OPEN', ended: true, openingPosted: true, missing: 0, needsReview: 0, uncovered: 0 });
      await closePeriod(tx, { userId: f.actorId, year: 2032, month: 1 });
      await reopenPeriod(tx, { userId: f.actorId, year: 2032, month: 1, reason: '  ' });
      expect((await periodDetail(tx, { year: 2032, month: 1 })).history.at(-1)).toMatchObject({ action: 'REOPEN', reason: 'Month reopened' });
      await expect(periodDetail(tx, { year: 2033, month: 1 })).rejects.toThrow(/not in the books/);
    }, true);
  });

  it('posts balanced manual journals in open months only and never on control accounts', async () => {
    await withAccountingFixture(async (tx, f) => {
      await booksFrom2032(tx);
      const expense = ledgerAccountId('626991'), owner = ledgerAccountId('451521'), cash = ledgerAccountId('530010');
      const line = (accountId: string, side: 'DEBIT' | 'CREDIT', amount: string) => ({ accountId, side, branchId: f.branchId, currency: 'USD' as const, nativeAmount: amount });
      const base = { userId: f.actorId, entryDate: '2032-02-10', reason: 'Owner paid rent personally / دفع المالك الإيجار' };

      await expect(createManualJournal(tx, { ...base, requestId: randomUUID(), lines: [line(expense, 'DEBIT', '50'), line(cash, 'CREDIT', '50')] })).rejects.toThrow(/kept by business operations/);
      await expect(createManualJournal(tx, { ...base, requestId: randomUUID(), lines: [line(expense, 'DEBIT', '50'), line(owner, 'CREDIT', '49.99')] })).rejects.toThrow(/differ by USD 0.01/);
      // No note: the journal, its lines and its reversal carry the automatic sentence.
      const blankId = randomUUID(), blankLines = [line(expense, 'DEBIT', '1'), line(owner, 'CREDIT', '1')];
      const blank = await createManualJournal(tx, { ...base, reason: ' ', requestId: blankId, lines: blankLines });
      expect([blank.memo, blank.lines[0].description]).toEqual(['Manual journal', 'Manual journal']);
      expect((await createManualJournal(tx, { ...base, reason: undefined, requestId: blankId, lines: blankLines })).id).toBe(blank.id);
      // The same key with other figures is not the same save.
      await expect(createManualJournal(tx, { ...base, reason: '', requestId: blankId, lines: [line(expense, 'DEBIT', '2'), line(owner, 'CREDIT', '2')] })).rejects.toThrow(/already posted from an earlier try/);
      // Nor is one with another line note; the refusal names the journal that was posted.
      await expect(createManualJournal(tx, { ...base, reason: '', requestId: blankId, lines: [{ ...blankLines[0], description: 'December rent' }, blankLines[1]] }))
        .rejects.toMatchObject({ details: { posted: { id: blank.id, number: blank.number } } });
      const undone = await reverseManualJournal(tx, { userId: f.actorId, entryId: blank.id, entryDate: base.entryDate });
      expect(undone.memo).toContain('Journal reversed');
      expect((await journalEntryDetail(tx, blank.id)).reversedBy).toBe(undone.number);
      expect((await createManualJournal(tx, { ...base, reason: '', requestId: blankId, lines: blankLines })).id).toBe(blank.id);
      await expect(createManualJournal(tx, { ...base, entryDate: '2032-04-01', requestId: randomUUID(), lines: [line(expense, 'DEBIT', '50'), line(owner, 'CREDIT', '50')] })).rejects.toThrow(/future/);

      const requestId = randomUUID();
      const entry = await createManualJournal(tx, { ...base, requestId, lines: [line(expense, 'DEBIT', '50'), line(owner, 'CREDIT', '50')] });
      expect([entry.kind, entry.memo, entry.entryDate.toISOString().slice(0, 10)]).toEqual(['MANUAL', base.reason, '2032-02-10']);
      expect((await createManualJournal(tx, { ...base, requestId, lines: [line(expense, 'DEBIT', '50'), line(owner, 'CREDIT', '50')] })).id).toBe(entry.id);

      // LBP lines carry the admin's USD value; the journal balances in USD exactly.
      const lbp = await createManualJournal(tx, { ...base, requestId: randomUUID(), lines: [
        { accountId: expense, side: 'DEBIT', branchId: f.branchId, currency: 'LBP', nativeAmount: '895000', amountUsd: '10' }, line(owner, 'CREDIT', '10')] });
      expect(lbp.lines.find(row => row.currency === 'LBP')!.exchangeRate.toFixed(6)).toBe('89500.000000');

      await closePeriod(tx, { userId: f.actorId, year: 2032, month: 2 });
      await expect(createManualJournal(tx, { ...base, requestId: randomUUID(), lines: [line(expense, 'DEBIT', '5'), line(owner, 'CREDIT', '5')] })).rejects.toThrow(/closed; choose a date in an open month/);
      await expect(reverseManualJournal(tx, { userId: f.actorId, entryId: entry.id, entryDate: '2032-02-20', reason: 'Wrong month / شهر خاطئ' })).rejects.toThrow(/closed/);
      const reversal = await reverseManualJournal(tx, { userId: f.actorId, entryId: entry.id, entryDate: '2032-03-01', reason: 'Paid by the shop / دفعها المحل' });
      expect([reversal.kind, reversal.reversalOfId]).toEqual(['REVERSAL', entry.id]);
      expect(reversal.lines.map(row => [row.accountId, row.side, row.amountUsd.toFixed(2)]).sort()).toEqual([[expense, 'CREDIT', '50.00'], [owner, 'DEBIT', '50.00']].sort());
      await expect(reverseManualJournal(tx, { userId: f.actorId, entryId: entry.id, entryDate: '2032-03-02', reason: 'again' })).rejects.toThrow(/already reversed/);
      // The original is untouched.
      const original = await tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: { lines: true } });
      expect(original.lines.map(row => [row.side, row.amountUsd.toFixed(2)]).sort()).toEqual([['CREDIT', '50.00'], ['DEBIT', '50.00']]);
    }, true);
  });
});
