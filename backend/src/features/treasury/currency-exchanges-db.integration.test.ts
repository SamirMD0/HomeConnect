import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { TreasuryService } from './treasury.service';
import { recordCurrencyExchange, reverseCurrencyExchange, listCurrencyExchanges } from './currency-exchanges';

describe.runIf(treasuryDbEnabled)('paired single-currency exchange vouchers', () => {
  let f: TreasuryFixture, rateId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture();
    const rate = await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000',
      effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id, note: 'Owned exchange test rate' } });
    rateId = rate.id;
    for (const [boxId, countedBalance] of [[f.cashUsd.id, '1000'], [f.cashLbp.id, '0']]) await runFinancialTransaction(tx => TreasuryService.openBox(tx,
      { branchId: f.branch.id, userId: f.admin.id, boxId, countedBalance, businessDate: today() }));
  }, 60000);
  afterEach(async () => { if (rateId) await f.db.exchangeRate.delete({ where: { id: rateId } }); await f?.close(); }, 60000);
  const command = () => ({ branchId: f.branch.id, userId: f.admin.id, fromBoxId: f.cashUsd.id, toBoxId: f.cashLbp.id,
    fromAmount: '100', toAmount: '9100000', businessDate: today(), reason: 'Synthetic exchange dealer quote', requestId: randomUUID() });

  it('exchanges $100 at 91000 versus 90000 official with a $1.11 gain and one OUT plus one IN voucher', async () => {
    const input = command();
    const exchange = await runFinancialTransaction(tx => recordCurrencyExchange(tx, input));
    expect([exchange.rateUsed.toFixed(6), exchange.officialRate.toFixed(6), exchange.gainUsd.toFixed(2)]).toEqual(['91000.000000', '90000.000000', '1.11']);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('900.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashLbp.id } })).balance.toFixed(0)).toBe('9100000');
    const vouchers = await f.db.treasuryVoucher.findMany({ where: { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id }, include: { entries: true } });
    expect(vouchers).toHaveLength(2);
    expect(vouchers.map(row => `${row.type}:${row.sourceDirection}:${row.currency}:${row.amount.toFixed(2)}`).sort())
      .toEqual(['PAYMENT:OUT:USD:100.00', 'RECEIPT:IN:LBP:9100000.00']);
    expect(vouchers.every(row => row.entries.length === 1 && row.entries[0].currency === row.currency)).toBe(true);
    expect((await runFinancialTransaction(tx => recordCurrencyExchange(tx, input))).id).toBe(exchange.id);
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, toAmount: '9200000' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('reverses both vouchers together once, preserving the original amounts and gain', async () => {
    const exchange = await runFinancialTransaction(tx => recordCurrencyExchange(tx, command()));
    const input = { branchId: f.branch.id, userId: f.admin.id, exchangeId: exchange.id, reason: 'Wrong exchange recorded' };
    await runFinancialTransaction(tx => reverseCurrencyExchange(tx, input));
    await runFinancialTransaction(tx => reverseCurrencyExchange(tx, input));
    const vouchers = await f.db.treasuryVoucher.findMany({ where: { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id } });
    expect(vouchers.filter(row => row.status === 'REVERSED')).toHaveLength(2);
    expect(vouchers.filter(row => row.type === 'REVERSAL' && row.status === 'POSTED')).toHaveLength(2);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('1000.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashLbp.id } })).balance.toFixed(0)).toBe('0');
    expect((await f.db.currencyExchange.findUniqueOrThrow({ where: { id: exchange.id } })).gainUsd.toFixed(2)).toBe('1.11');
  });

  it('rolls back both sides if the target date is closed, and refuses insufficient source cash', async () => {
    const input = command();
    await f.db.cashBox.update({ where: { id: f.cashLbp.id }, data: { closedThrough: new Date(`${today()}T00:00:00Z`) } });
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, input))).rejects.toMatchObject({ code: 'TREASURY_DATE_CLOSED' });
    expect(await f.db.currencyExchange.count({ where: { branchId: f.branch.id } })).toBe(0);
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'CURRENCY_EXCHANGE', branchId: f.branch.id } })).toBe(0);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('1000.00');
    await f.db.cashBox.update({ where: { id: f.cashLbp.id }, data: { closedThrough: null } });
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, fromAmount: '1001' }))).rejects.toThrow(/enough money|cash|zero/i);
  });

  it('refuses same currency, wallet use, cross-branch choices and non-admin access', async () => {
    const input = command();
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, toBoxId: f.bankUsd.id }))).rejects.toThrow(/different currenc/i);
    const wallet = await runFinancialTransaction(tx => TreasuryService.chequeWallet(tx, f.branch.id, 'LBP', f.admin.id));
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, toBoxId: wallet.id }))).rejects.toThrow(/cheque/i);
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, branchId: f.foreignBranch.id }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(runFinancialTransaction(tx => recordCurrencyExchange(tx, { ...input, userId: f.accountant.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => listCurrencyExchanges(tx, f.employee.id, f.scope))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rolls back both reversals if the received currency was spent', async () => {
    const exchange = await runFinancialTransaction(tx => recordCurrencyExchange(tx, command()));
    await runFinancialTransaction(tx => TreasuryService.pay(tx, { branchId: f.branch.id, userId: f.admin.id, amount: '9100000', currency: 'LBP',
      exchangeRate: '90000', businessDate: today(), boxId: f.cashLbp.id, method: 'CASH_LBP', sourceType: 'TEST_PAYOUT', sourceId: randomUUID() }));
    await expect(runFinancialTransaction(tx => reverseCurrencyExchange(tx, { branchId: f.branch.id, userId: f.admin.id,
      exchangeId: exchange.id, reason: 'Cannot recover the received currency' }))).rejects.toThrow(/enough money|cash|zero/i);
    expect((await f.db.currencyExchange.findUniqueOrThrow({ where: { id: exchange.id } })).reversedAt).toBeNull();
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id, status: 'REVERSED' } })).toBe(0);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('900.00');
  });
});
