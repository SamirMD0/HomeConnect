import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense } from '../treasury/expenses';
import { captureAccountingTransaction } from './capture-transaction';
import { applyDefaultToAllProductsIn, setDefaultTaxProfileIn, taxSettings } from '../tax/tax-settings.service';
import { catchUp, completeness, openingPreview, postOpening, startDateProblem, updateAccountingSettings } from './opening.service';

// Dates sit far after anything other suites leave in the shared test database,
// so the roll-back only sees this fixture's events.
const LIVE = new Date('2031-12-20T08:00:00Z');
const START = '2032-01-01';

async function prepare(tx: Prisma.TransactionClient, f: { actorId: string; branchId: string; cashUsdId: string }) {
  await tx.accountingSettings.update({ where: { id: 1 }, data: { captureLiveAt: LIVE, homeBranchId: f.branchId, startDate: new Date(`${START}T00:00:00Z`) } });
  await tx.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: new Date('2031-12-01T00:00:00Z'), createdById: f.actorId } });
  const capitalIn = await tx.expenseCategory.create({ data: { nameEn: 'Capital', nameAr: 'رأس المال', kind: 'CAPITAL_IN' } });
  const expense = await tx.expenseCategory.create({ data: { nameEn: 'Expense', nameAr: 'مصروف', kind: 'EXPENSE' } });
  const funded = await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: capitalIn.id, businessDate: '2031-12-25', amount: '100', currency: 'USD', note: 'Capital / رأس المال', requestId: randomUUID() });
  await captureAccountingTransaction(tx);
  const spent = await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: expense.id, businessDate: '2032-01-10', amount: '10', currency: 'USD', note: 'Bill / فاتورة', requestId: randomUUID() });
  await captureAccountingTransaction(tx);
  return { funded, spent, expenseCategoryId: expense.id };
}

describe('opening start date rule', () => {
  it('requires the first of a month on or after capture went live', () => {
    expect(startDateProblem('2032-01-01', '2031-12-20')).toBeNull();
    expect(startDateProblem('2032-01-15', '2031-12-20')?.code).toBe('START_DATE_NOT_MONTH_START');
    const early = startDateProblem('2031-12-01', '2031-12-20');
    expect(early?.code).toBe('START_BEFORE_CAPTURE');
    expect(early?.message).toContain('2032-01-01');
    expect(startDateProblem('2031-13-01', '2031-12-20')?.code).toBe('START_DATE_INVALID');
  });
});

describe.runIf(accountingDbEnabled)('opening preview, post and catch-up', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-01-15T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('rolls current balances back by captured effects, posts once and catches up later events', async () => {
    await withAccountingFixture(async (tx, f) => {
      const { funded, spent, expenseCategoryId } = await prepare(tx, f);
      // Accounting is still off: captured events wait for the opening.
      expect(await tx.journalEntry.count({ where: { sourceId: { in: [funded.id, spent.id] } } })).toBe(0);

      const preview = await openingPreview(tx, START);
      const box = preview.rows.find(row => row.cashBoxId === f.cashUsdId)!;
      expect([box.code, box.currentNative, box.capturedNative, box.openingNative, box.openingUsd]).toEqual(['530010', '90.00', '-10.00', '100.00', '100.00']);
      // Owner capital balances each branch (the shared test database may hold other unassigned stock at home).
      const branchNet = preview.rows.filter(row => row.branchId === f.branchId).reduce((sum, row) => sum + Math.round(Number(row.openingUsd) * 100), 0);
      expect(preview.capital.find(row => row.branchId === f.branchId)).toEqual({ branchId: f.branchId, side: 'CREDIT', amountUsd: (branchNet / 100).toFixed(2) });
      expect(preview.totals.debitUsd).toBe(preview.totals.creditUsd);
      expect(preview.blockers).toEqual([]);
      expect(preview.lbpRate).toBe('89500.000000');

      expect((await openingPreview(tx, '2031-12-01')).blockers.map(item => item.code)).toContain('START_BEFORE_CAPTURE');
      await expect(postOpening(tx, { userId: f.actorId, startDate: START, hash: 'stale' })).rejects.toThrow(/review the preview again/);

      const posted = await postOpening(tx, { userId: f.actorId, startDate: START, hash: preview.hash });
      expect(posted.number).toBe('JV-2032-000001');
      const opening = await tx.journalEntry.findUniqueOrThrow({ where: { id: posted.entryId }, include: { lines: { include: { account: true } } } });
      expect(opening.kind).toBe('OPENING');
      const mine = opening.lines.filter(line => line.branchId === f.branchId).map(line => [line.account.code, line.side, line.amountUsd.toFixed(2), line.cashBoxId]).sort();
      expect(mine).toContainEqual(['530010', 'DEBIT', '100.00', f.cashUsdId]);
      expect(mine).toContainEqual(['101301', 'CREDIT', (branchNet / 100).toFixed(2), null]);
      const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
      expect(settings.openingEntryId).toBe(posted.entryId);

      // The later bill posts on its own date; the earlier capital is inside the opening.
      const spentEntry = await tx.journalEntry.findFirstOrThrow({ where: { sourceType: 'EXPENSE', sourceId: spent.id }, include: { lines: { include: { account: true } } } });
      expect(spentEntry.entryDate.toISOString().slice(0, 10)).toBe('2032-01-10');
      expect(spentEntry.lines.map(line => [line.account.code, line.side, line.amountUsd.toFixed(2)]).sort()).toEqual([['530010', 'CREDIT', '10.00'], ['626991', 'DEBIT', '10.00']]);
      expect(await tx.journalEntry.count({ where: { sourceId: funded.id } })).toBe(0);
      expect(posted.caughtUp.posted).toBeGreaterThanOrEqual(1);
      expect((await catchUp(tx)).posted).toBe(0);
      await expect(postOpening(tx, { userId: f.actorId, startDate: START, hash: preview.hash })).rejects.toThrow(/already posted/);
      await expect(updateAccountingSettings(tx, { homeBranchId: f.branchId })).rejects.toThrow(/locked/);

      // A late, back-dated entry captured after the opening posts in the start month.
      const late = await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: expenseCategoryId, businessDate: '2031-12-28', amount: '5', currency: 'USD', note: 'Late bill / فاتورة متأخرة', requestId: randomUUID() });
      await captureAccountingTransaction(tx);
      const lateEntry = await tx.journalEntry.findFirstOrThrow({ where: { sourceType: 'EXPENSE', sourceId: late.id } });
      expect(lateEntry.entryDate.toISOString().slice(0, 10)).toBe(START);

      const report = await completeness(tx, { from: '2031-12-01', pageSize: 1000 });
      const status = (id: string) => report.rows.find(row => row.sourceType === 'EXPENSE' && row.sourceId === id)?.status;
      expect([status(funded.id), status(spent.id), status(late.id)]).toEqual(['OPENING_ABSORBED', 'POSTED', 'POSTED']);
      expect(report.counts.MISSING).toBe(0);
    });
  });

  it('blocks the preview until a home branch is chosen and checks the start date', async () => {
    await withAccountingFixture(async (tx, f) => {
      await tx.accountingSettings.update({ where: { id: 1 }, data: { captureLiveAt: LIVE, homeBranchId: null } });
      expect((await openingPreview(tx, START)).blockers.map(item => item.code)).toContain('HOME_BRANCH_MISSING');
      await expect(updateAccountingSettings(tx, { startDate: '2031-12-01' })).rejects.toThrow(/2032-01-01/);
      await updateAccountingSettings(tx, { startDate: START, homeBranchId: f.branchId });
      const preview = await openingPreview(tx, START);
      expect(preview.homeBranchId).toBe(f.branchId);
      // An opening with nothing in it is refused when posted, so the preview says so first.
      expect(preview.blockers.some(item => item.code === 'NO_BALANCES')).toBe(preview.blockers.every(item => item.code === 'NO_BALANCES') && preview.rows.length + preview.capital.length < 2);
    });
  });

  it('blocks the opening while sales would carry VAT, because taxed sales are refused once the books open', async () => {
    await withAccountingFixture(async (tx, f) => {
      await prepare(tx, f);
      expect((await openingPreview(tx, START)).blockers.map(item => item.code)).not.toContain('SALES_TAX_PROFILE');
      const rate = await tx.taxRate.create({ data: { code: `T11-${randomUUID().slice(0, 8)}`, name: 'Standard', nameAr: 'قياسي', ratePercent: '11.000', effectiveFrom: new Date('2026-01-01T00:00:00Z'), createdById: f.actorId } });
      await tx.taxProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      const profile = await tx.taxProfile.create({ data: { code: `P11-${randomUUID().slice(0, 8)}`, name: 'Standard', nameAr: 'قياسي', taxRateId: rate.id, isDefault: true } });
      const blocked = await openingPreview(tx, START);
      expect(blocked.blockers.find(item => item.code === 'SALES_TAX_PROFILE')?.sample).toEqual([`${profile.code}: 11.000%`]);
      await expect(postOpening(tx, { userId: f.actorId, startDate: START, hash: blocked.hash })).rejects.toThrow(/this shop has no sales VAT/);
      await tx.taxProfile.update({ where: { id: profile.id }, data: { isDefault: false } });
      expect((await openingPreview(tx, START)).blockers.map(item => item.code)).not.toContain('SALES_TAX_PROFILE');
    });
  });

  it('clears the sales VAT blocker with the Settings picker and the bulk product apply, without touching stored sales', async () => {
    await withAccountingFixture(async (tx, f) => {
      await prepare(tx, f);
      const tag = randomUUID().slice(0, 8);
      const from = new Date('2026-01-01T00:00:00Z');
      const r11 = await tx.taxRate.create({ data: { code: `T11-${tag}`, name: 'Standard', nameAr: 'قياسي', ratePercent: '11.000', effectiveFrom: from, createdById: f.actorId } });
      const r0 = await tx.taxRate.create({ data: { code: `T0-${tag}`, name: 'Zero', nameAr: 'صفر', ratePercent: '0.000', effectiveFrom: from, createdById: f.actorId } });
      await tx.taxProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      const standard = await tx.taxProfile.create({ data: { code: `P11-${tag}`, name: 'Standard', nameAr: 'قياسي', taxRateId: r11.id, isDefault: true } });
      const zero = await tx.taxProfile.create({ data: { code: `P0-${tag}`, name: 'Zero', nameAr: 'صفر', taxRateId: r0.id } });
      const product = await tx.product.create({ data: { name: `Taxed ${tag}`, sku: `TX-${tag}`, model: 'TX', createdById: f.actorId, taxProfileId: standard.id } as never });
      const before = await tx.$queryRaw<Array<{ rows: string }>>`SELECT md5(string_agg(t::text, '|' ORDER BY id))::text AS rows FROM sales_order_items t`;

      const picked = await setDefaultTaxProfileIn(tx, { taxProfileId: zero.id, userId: f.actorId });
      expect(picked.profiles.filter(row => row.isDefault).map(row => row.code)).toEqual([zero.code]);
      // The product still carries its own 11% profile, so the opening stays blocked.
      expect((await openingPreview(tx, START)).blockers.find(item => item.code === 'SALES_TAX_PROFILE')?.sample).toEqual([`${standard.code}: 11.000%`]);

      const count = (await taxSettings(tx)).productsWithOwnProfile;
      expect(count).toBeGreaterThanOrEqual(1);
      await expect(applyDefaultToAllProductsIn(tx, { expectedCount: count + 1, userId: f.actorId })).rejects.toThrow(/changed to/);
      expect((await applyDefaultToAllProductsIn(tx, { expectedCount: count, userId: f.actorId })).updated).toBe(count);
      expect((await tx.product.findUniqueOrThrow({ where: { id: product.id } })).taxProfileId).toBeNull();
      expect((await openingPreview(tx, START)).blockers.map(item => item.code)).not.toContain('SALES_TAX_PROFILE');

      expect(await tx.$queryRaw`SELECT md5(string_agg(t::text, '|' ORDER BY id))::text AS rows FROM sales_order_items t`).toEqual(before);
      expect((await tx.activityLog.findMany({ where: { userId: f.actorId, action: { startsWith: 'TAX_' } }, orderBy: { createdAt: 'asc' } })).map(row => row.action))
        .toEqual(['TAX_DEFAULT_PROFILE_CHANGED', 'TAX_PRODUCTS_SET_TO_DEFAULT']);
    });
  }, 30_000);

  it('refuses a default whose rate is not in effect today', async () => {
    await withAccountingFixture(async (tx, f) => {
      const tag = randomUUID().slice(0, 8);
      const ended = await tx.taxRate.create({ data: { code: `TE-${tag}`, name: 'Old', nameAr: 'قديم', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01T00:00:00Z'), effectiveTo: new Date('2020-12-31T00:00:00Z'), createdById: f.actorId } });
      const old = await tx.taxProfile.create({ data: { code: `PE-${tag}`, name: 'Old', nameAr: 'قديم', taxRateId: ended.id } });
      await expect(setDefaultTaxProfileIn(tx, { taxProfileId: old.id, userId: f.actorId })).rejects.toThrow(/no rate in effect today/);
    });
  }, 30_000);
});
