import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
async function money() {
  expect(existsSync('backend/src/features/accounting/money.ts'), 'accounting money rules must exist').toBe(true);
  return import('./money.js');
}
const branchId = '00000000-0000-4000-8000-000000000001';
const line = (side: 'DEBIT' | 'CREDIT', amountUsd: string, nativeAmount = amountUsd) => ({ accountKey: 'OTHER_EXPENSES', side, amountUsd, nativeAmount, currency: 'USD' as const, exchangeRate: '1', branchId, description: 'Test / اختبار' });
describe('accounting exact money', () => {
  it('retains a positive LBP native line when its USD amount is zero', async () => {
    const { balanceJournalLines } = await money();
    const input = { ...line('DEBIT','0','1'), currency: 'LBP' as const, exchangeRate: '90000' };
    expect(balanceJournalLines([input,{ ...input, side: 'CREDIT' }])).toEqual([input,{ ...input, side: 'CREDIT' }]);
  });
  it.each(['0.01','0.05'])('posts a conversion residue of %s to the approved FX rounding account', async residue => {
    const { balanceJournalLines } = await money();
    const result = balanceJournalLines([line('DEBIT','1'),line('CREDIT',String(1-Number(residue)))]);
    expect(result.at(-1)).toMatchObject({ accountKey: 'ROUNDING_GAIN', side: 'CREDIT', amountUsd: residue, nativeAmount: residue, currency: 'USD', exchangeRate: '1', description: 'rounding / تقريب' });
  });
  it('refuses a substantive discrepancy and refuses any rounding for a manual journal', async () => {
    const { balanceJournalLines } = await money();
    expect(() => balanceJournalLines([line('DEBIT','1'),line('CREDIT','0.94')])).toThrow(/0.05/);
    expect(() => balanceJournalLines([line('DEBIT','1'),line('CREDIT','0.99')],false)).toThrow();
  });
  it.each([
    { ...line('DEBIT','-1') }, { ...line('DEBIT','1','0') }, { ...line('DEBIT','1.001') },
    { ...line('DEBIT','1'), exchangeRate: '0' }, { ...line('DEBIT','1'), exchangeRate: '90000' },
    { ...line('DEBIT','1'), currency: 'LBP', nativeAmount: '1.5', exchangeRate: '90000' },
  ])('rejects invalid saved money instead of silently coercing it: %j', async input => {
    const { balanceJournalLines } = await money();
    expect(() => balanceJournalLines([input as Parameters<typeof balanceJournalLines>[0][number],line('CREDIT','1')])).toThrow();
  });
  it('allocates cumulative cents over 200 six-decimal inventory effects without changing Decimal globals', async () => {
    const { cumulativeInventoryCents } = await money();
    let exact = '0', posted = '0';
    const amounts: string[] = [];
    for (let i=0;i<200;i++) {
      const result = cumulativeInventoryCents(exact,posted,'0.005000');
      exact=result.exactUsd;posted=result.postedUsd;amounts.push(result.deltaUsd);
    }
    expect(exact).toBe('1.000000');
    expect(posted).toBe('1.00');
    expect(amounts.slice(0,4)).toEqual(['0.01','0.00','0.01','0.00']);
    expect(cumulativeInventoryCents(exact,posted,'-1')).toEqual({ exactUsd: '0.000000', postedUsd: '0.00', deltaUsd: '-1.00' });
  });
});
