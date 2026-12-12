import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';

describe.runIf(treasuryDbEnabled)('Phase 3B schema preserves money constraints', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  it('allows a counted zero wallet and refuses to overdraw it', async () => {
    const id = randomUUID();
    await f.db.$executeRaw`INSERT INTO cash_boxes (id, "branchId", name, kind, currency, "openedAt", "openedById", "updatedAt")
      VALUES (${id}::uuid, ${f.branch.id}::uuid, 'Cheque wallet', 'CHEQUE_WALLET', 'USD', CURRENT_TIMESTAMP, ${f.admin.id}::uuid, CURRENT_TIMESTAMP)`;
    await expect(f.db.$executeRaw`UPDATE cash_boxes SET balance = -1 WHERE id = ${id}::uuid`).rejects.toThrow(/cash_boxes_negative_check/);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2)).toBe('0.00');
  });

  it('still refuses mixed-currency entries even after treasury extras are added', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const voucher = await f.db.$transaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.admin.id,
      amount: '1', currency: 'USD', exchangeRate: '1', businessDate: '2026-12-08', method: 'CASH', sourceType: 'SCHEMA_TEST', sourceId: randomUUID() }));
    await expect(f.db.$executeRaw`INSERT INTO treasury_entries (id, "branchId", currency, "businessDate", "voucherId", "boxId", amount)
      VALUES (${randomUUID()}::uuid, ${f.branch.id}::uuid, 'LBP', '2026-12-08'::date, ${voucher.id}::uuid, ${f.cashLbp.id}::uuid, 90000)`)
      .rejects.toThrow(/treasury_entries_voucherId_branchId_currency_businessDate_fkey/);
  });
});
