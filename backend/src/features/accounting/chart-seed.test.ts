import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const seedPath = resolve(process.cwd(), 'backend/src/features/accounting/chart-seed.ts');
async function chart() {
  expect(existsSync(seedPath), 'the approved accounting chart seed must exist').toBe(true);
  return import('./chart-seed.js');
}

describe('approved Lebanese accounting chart', () => {
  it('uses the exact approved cash and bank currency leaves with honest shop provenance', async () => {
    const { ledgerAccountSeed, postingRuleSeed, ledgerSourceCodes } = await chart();
    for (const [systemKey, code, parentCode] of [
      ['CASH_ON_HAND_USD', '530010', '5300'], ['CASH_ON_HAND_LBP', '530011', '5300'],
      ['BANK_USD', '512110', '5121'], ['BANK_LBP', '512111', '5121'],
      ['CHEQUES_TO_COLLECT_USD', '540010', '5400'], ['CHEQUES_TO_COLLECT_LBP', '540011', '5400'],
      ['STORE_CREDIT_LIABILITY', '419110', '4191'],
    ]) {
      expect(postingRuleSeed.find(rule => rule.systemKey === systemKey)?.accountCode).toBe(code);
      expect(ledgerAccountSeed.find(account => account.code === code)).toMatchObject({
        origin: 'SHOP_SUBACCOUNT', parentCode, sourceGroupCode: parentCode, isPostable: true, isControl: true,
      });
      expect(ledgerSourceCodes).not.toContain(code);
    }
  });

  it('protects liability advances and neutral equity rather than inheriting Odoo types', async () => {
    const { ledgerAccountSeed, postingRuleSeed } = await chart();
    expect(ledgerAccountSeed.find(account => account.code === '419101')).toMatchObject({ nature: 'LIABILITY', origin: 'SOURCE', isControl: true });
    expect(ledgerAccountSeed.find(account => account.code === '451521')).toMatchObject({ nature: 'EQUITY', nameEn: 'Owner current account', nameAr: 'الحساب الجاري للمالك', sourceNameEn: 'Partners balance Cr.' });
    expect(postingRuleSeed.find(rule => rule.systemKey === 'OTHER_EXPENSES')?.accountCode).toBe('626991');
    for (const key of ['STOCK_LOSS', 'CASH_SHORTAGE']) expect(postingRuleSeed.find(rule => rule.systemKey === key)?.accountCode).toBe('688000');
    for (const key of ['STOCK_GAIN', 'CASH_OVERAGE']) expect(postingRuleSeed.find(rule => rule.systemKey === key)?.accountCode).toBe('788100');
    expect(postingRuleSeed.find(rule => rule.systemKey === 'ROUNDING_LOSS')?.accountCode).toBe('675100');
    expect(postingRuleSeed.find(rule => rule.systemKey === 'ROUNDING_GAIN')?.accountCode).toBe('775100');
  });

  it('preserves pinned source names, excludes forbidden accounts, and maps only active leaves', async () => {
    const { ledgerAccountSeed, postingRuleSeed, ledgerSourceCodes } = await chart();
    expect(new Set(ledgerAccountSeed.map(row => row.code)).size).toBe(ledgerAccountSeed.length);
    for (const account of ledgerAccountSeed) {
      expect(account.accountClass).toBeGreaterThanOrEqual(1);
      expect(account.accountClass).toBeLessThanOrEqual(7);
      expect(account.nameAr.trim()).not.toBe('');
      expect(account.nameEn.trim()).not.toBe('');
      if (account.origin === 'SHOP_SUBACCOUNT') expect(ledgerSourceCodes).not.toContain(account.code);
      else expect(account.sourceNameEn).not.toBe('');
    }
    expect(ledgerAccountSeed.some(row => row.code.startsWith('442') || ['370003', '473001'].includes(row.code))).toBe(false);
    for (const rule of postingRuleSeed) expect(ledgerAccountSeed.find(row => row.code === rule.accountCode)).toMatchObject({ isPostable: true, isActive: true });
    for (const code of ['1', '2', '3', '4', '5', '6', '7']) expect(ledgerAccountSeed.find(row => row.code === code)?.isPostable).toBe(false);
    const text = readFileSync(seedPath, 'utf8');
    for (const provenance of ['4bbcc57986a5948c846ed284020720fcf4c66c12', '9b1492818b62dda40b56f42df3e8ba9746367376', 'LGPL-3', 'SHOP_SUBACCOUNT', '2026-12-09']) expect(text).toContain(provenance);
  });
});
