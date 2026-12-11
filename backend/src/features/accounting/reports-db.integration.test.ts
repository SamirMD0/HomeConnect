import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense, reverseExpense } from '../treasury/expenses';
import { TreasuryService } from '../treasury/treasury.service';
import { decideIncomingCheque, decideOutgoingCheque, recordWrittenCheque } from '../treasury/cheques';
import { captureAccountingTransaction } from './capture-transaction';
import { ledgerAccountId } from './chart-seed';
import { createManualJournal } from './manual-journals';
import { openingPreview, postOpening } from './opening.service';
import { balanceSheet, journalReport, ledgerReport, partyStatement, profitAndLoss, reconciliation, traceEntry, trialBalance } from './reports.service';

type F = { actorId: string; branchId: string; cashUsdId: string; cashLbpId: string };
// The books start in 2032 so the shared test database's leftovers sit inside the opening.
async function openBooks(tx: Prisma.TransactionClient, f: F) {
  await tx.accountingSettings.update({ where: { id: 1 }, data: { captureLiveAt: new Date('2031-12-20T08:00:00Z'), homeBranchId: f.branchId, startDate: new Date('2032-01-01T00:00:00Z') } });
  await tx.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: new Date('2031-12-01T00:00:00Z'), createdById: f.actorId } });
  const capital = await tx.expenseCategory.create({ data: { nameEn: 'Capital', nameAr: 'رأس المال', kind: 'CAPITAL_IN' } });
  await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: capital.id, businessDate: '2031-12-25', amount: '500', currency: 'USD', note: 'Capital / رأس المال', requestId: randomUUID() });
  await captureAccountingTransaction(tx);
  const preview = await openingPreview(tx, '2032-01-01');
  expect(preview.blockers).toEqual([]);
  await postOpening(tx, { userId: f.actorId, startDate: '2032-01-01', hash: preview.hash });
}

describe.runIf(accountingDbEnabled)('accounting reports and reconciliation', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-02-15T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('reconciles every control to zero with nonzero R2 and R3 bridges, and the statements agree', async () => {
    await withAccountingFixture(async (tx, f) => {
      await openBooks(tx, f);
      const expenseCategory = await tx.expenseCategory.create({ data: { nameEn: 'Expense', nameAr: 'مصروف', kind: 'EXPENSE' } });
      await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: expenseCategory.id, businessDate: '2032-01-10', amount: '10', currency: 'USD', note: 'Bill / فاتورة', requestId: randomUUID() });
      await captureAccountingTransaction(tx);

      // R2: a customer cheque deposited and not yet cleared.
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Report customer', phone: randomUUID(), createdBy: f.actorId } });
      const bank = await tx.cashBox.create({ data: { branchId: f.branchId, name: 'Bank', kind: 'BANK', currency: 'USD', allowNegative: true } });
      const debt = await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Report obligation', originalAmount: '100', baseOriginalAmount: '100', recognitionDate: new Date('2032-01-12'), dueDate: new Date('2032-03-01'), createdById: f.actorId } });
      const payment = await tx.payment.create({ data: { branchId: f.branchId, customerId: customer.id, totalAmount: '100', baseAmount: '100', paymentDate: new Date('2032-01-12'), paymentMethod: 'CHECK', createdById: f.actorId } });
      await TreasuryService.receivePayment(tx, payment, { cheque: { number: randomUUID(), bankName: 'Bank', partyName: 'Customer', issueDate: '2032-01-12', dueDate: '2032-01-15' } });
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, debtId: debt.id, amount: '100', paymentAmount: '100' } });
      await captureAccountingTransaction(tx);
      const received = await tx.cheque.findUniqueOrThrow({ where: { paymentId: payment.id } });
      await decideIncomingCheque(tx, { branchId: f.branchId, userId: f.actorId, chequeId: received.id, businessDate: '2032-01-15', action: 'DEPOSIT', bankBoxId: bank.id });
      await captureAccountingTransaction(tx);

      // R3: a supplier paid by a written cheque that has not cleared.
      const supplier = await tx.supplier.create({ data: { name: 'Report supplier', phone: randomUUID(), branchId: f.branchId, createdById: f.actorId } });
      await tx.supplierTransaction.create({ data: { branchId: f.branchId, supplierId: supplier.id, type: 'SUPPLIER_DEBT', direction: 'INCREASE_OWED', amount: '300', currency: 'USD', baseAmount: '300', description: 'Supplier bill', transactionDate: new Date('2032-01-20'), createdById: f.actorId } });
      await captureAccountingTransaction(tx);
      const supplierPayment = await tx.supplierTransaction.create({ data: { branchId: f.branchId, supplierId: supplier.id, type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED', paymentMethod: 'CHEQUE', amount: '120', currency: 'USD', baseAmount: '120', description: 'Cheque payment', transactionDate: new Date('2032-01-25'), createdById: f.actorId } });
      const written = await recordWrittenCheque(tx, supplierPayment, { number: randomUUID(), bankName: 'Bank', partyName: 'Supplier', issueDate: '2032-01-25', dueDate: '2032-02-20' }, bank.id, f.actorId);
      await captureAccountingTransaction(tx);

      await createManualJournal(tx, { userId: f.actorId, requestId: randomUUID(), entryDate: '2032-02-10', reason: 'Owner paid rent / دفع المالك الإيجار',
        lines: [{ accountId: ledgerAccountId('626991'), side: 'DEBIT', branchId: f.branchId, currency: 'USD', nativeAmount: '25' }, { accountId: ledgerAccountId('451521'), side: 'CREDIT', branchId: f.branchId, currency: 'USD', nativeAmount: '25' }] });

      const rec = await reconciliation(tx);
      expect(rec.sections.BOX.concat(rec.sections.CUSTOMER, rec.sections.SUPPLIER, rec.sections.STAFF, rec.sections.INVENTORY, rec.sections.GRNI).filter(row => row.difference !== '0.00' && row.difference !== '0')).toEqual([]);
      expect(rec.zero).toBe(true);
      expect(rec.inventory.operationalUsd).toBe(rec.inventory.ledgerUsd);
      const r3 = rec.bridges.r3.find(row => row.supplierId === supplier.id)!;
      expect([r3.currency, r3.issuedNotCleared, r3.cheques]).toEqual(['USD', '120.00', [written.number]]);
      const supplierRow = rec.sections.SUPPLIER.find(row => row.label.supplierId === supplier.id)!;
      expect([supplierRow.operational, supplierRow.bridge, supplierRow.expected, supplierRow.ledger, supplierRow.difference]).toEqual(['-180.00', '-120.00', '-300.00', '-300.00', '0.00']);
      const wallet = rec.bridges.r2.find(row => row.cashBoxId === received.walletBoxId)!;
      expect([wallet.walletBalance, wallet.chequesInClearing, wallet.ledgerInClearing, wallet.ledgerToCollect, wallet.holds]).toEqual(['100.00', '100.00', '100.00', '0.00', true]);

      const tb = await trialBalance(tx, { from: '2032-01-01', to: '2032-02-28' });
      expect(tb.balanced).toBe(true);
      // The opening entry sits in the Opening column even though it is dated on the first day of the period.
      const inRange = await tx.journalLine.findMany({ where: { entry: { entryDate: { gte: new Date('2032-01-01'), lte: new Date('2032-02-28') } } }, include: { entry: { select: { kind: true } } } });
      const sumOf = (rows: typeof inRange) => rows.filter(line => line.side === 'DEBIT').reduce((total, line) => total + Number(line.amountUsd), 0);
      const openingDebit = sumOf(inRange.filter(line => line.entry.kind === 'OPENING'));
      expect(openingDebit).toBeGreaterThan(0);
      expect(Number(tb.totals.debit)).toBeCloseTo(sumOf(inRange.filter(line => line.entry.kind !== 'OPENING')), 2);
      expect([Number(tb.totals.openingDebit) > 0, tb.totals.openingDebit]).toEqual([true, tb.totals.openingCredit]);
      const pl = await profitAndLoss(tx, { from: '2032-01-01', to: '2032-02-28' });
      expect([pl.totalRevenueUsd, pl.totalExpensesUsd, pl.netProfitUsd]).toEqual(['100.00', '35.00', '65.00']);
      expect(pl.managementNote.en).toContain('Phase 3B');
      const bs = await balanceSheet(tx, { asOf: '2032-02-28' });
      expect(bs.balanced).toBe(true);

      const customerStatement = await partyStatement(tx, { party: 'CUSTOMER', partyId: customer.id, from: '2032-01-01' });
      expect(customerStatement.currencies.map(row => [row.currency, row.opening, row.closing, row.rows.length])).toEqual([['USD', '0.00', '0.00', 2]]);
      const supplierStatement = await partyStatement(tx, { party: 'SUPPLIER', partyId: supplier.id });
      expect(supplierStatement.currencies.map(row => [row.currency, row.closing])).toEqual([['USD', '-300.00']]);

      const cashLedger = await ledgerReport(tx, { accountId: ledgerAccountId('530010'), cashBoxId: f.cashUsdId, from: '2032-01-05' });
      expect([cashLedger.openingUsd, cashLedger.closingUsd, cashLedger.rows.map(row => row.balanceNative)]).toEqual(['500.00', '490.00', ['490.00']]);
      const journal = await journalReport(tx, { from: '2032-01-01', to: '2032-02-28', pageSize: 100 });
      expect(journal.entries.every(entry => entry.lines.length >= 2)).toBe(true);
      expect(journal.entries.find(entry => entry.kind === 'OPENING')?.number).toBe('JV-2032-000001');

      // Clearing removes the R3 bridge and relieves the payable; still zero.
      await decideOutgoingCheque(tx, { branchId: f.branchId, userId: f.actorId, chequeId: written.id, businessDate: '2032-02-12', action: 'CLEAR', bankBoxId: bank.id });
      await captureAccountingTransaction(tx);
      const cleared = await reconciliation(tx);
      expect(cleared.zero).toBe(true);
      expect(cleared.bridges.r3.find(row => row.supplierId === supplier.id)).toBeUndefined();
      expect(cleared.sections.SUPPLIER.find(row => row.label.supplierId === supplier.id)?.ledger).toBe('-180.00');
    });
  });

  it('traces a sample of 200 posted entries back to their captured events and saved rows', async () => {
    await withAccountingFixture(async (tx, f) => {
      await openBooks(tx, f);
      const category = await tx.expenseCategory.create({ data: { nameEn: 'Expense', nameAr: 'مصروف', kind: 'EXPENSE' } });
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Sample customer', phone: randomUUID(), createdBy: f.actorId } });
      for (let index = 0; index < 80; index++) {
        const date = `2032-01-${String(2 + (index % 27)).padStart(2, '0')}`;
        const expense = await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: category.id, businessDate: date, amount: `${1 + (index % 4)}.25`, currency: 'USD', note: `Sample ${index} / عينة`, requestId: randomUUID() });
        await captureAccountingTransaction(tx);
        if (index % 2 === 0) { await reverseExpense(tx, { branchId: f.branchId, userId: f.actorId, expenseId: expense.id, reason: 'Sample reversal / عكس عينة' }); await captureAccountingTransaction(tx); }
        await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: `Sample debt ${index}`, originalAmount: `${10 + index}`, baseOriginalAmount: `${10 + index}`, recognitionDate: new Date(`${date}T00:00:00Z`), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
        await captureAccountingTransaction(tx);
      }
      const entries = await tx.journalEntry.findMany({ where: { entryDate: { gte: new Date('2032-01-01') }, kind: { not: 'OPENING' } }, orderBy: { number: 'asc' }, select: { id: true } });
      expect(entries.length).toBeGreaterThanOrEqual(200);
      // Deterministic spread over the whole range.
      const step = entries.length / 200;
      const sample = Array.from({ length: 200 }, (_, index) => entries[Math.floor(index * step)].id);
      const problems: unknown[] = [];
      for (const id of sample) {
        const trace = await traceEntry(tx, id);
        if (!trace.event || !trace.linesMatch || trace.changes.length === 0 || trace.changes.some(change => change.exists === false && change.operation !== 'DELETE')) problems.push(trace);
        else if (trace.event.sourceType !== trace.sourceType || trace.event.sourceId !== trace.sourceId) problems.push(trace);
      }
      expect(problems).toEqual([]);
      const rec = await reconciliation(tx);
      expect(rec.zero).toBe(true);
    });
  }, 300_000);
});
