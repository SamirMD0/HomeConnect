import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CustomerDeposits } from '../../../../../shared/deposits';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { buildSyncRecord } from '../../sync/sync-feed.service';
import { decideIncomingCheque } from '../cheques';
import { TreasuryService } from '../treasury.service';
import { putDepositOnOrder, releaseDeposits } from './deposit-links';
import { customerDeposits, depositInvoices, listDeposits } from './deposit-list';

describe.runIf(treasuryDbEnabled)("one customer's deposits, as sent to the phones", () => {
  let f: DepositFixture;
  beforeEach(async () => {
    f = await depositFixture();
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '500', businessDate: f.today }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  const mine = (id = f.customerId) => customerDeposits(f.db, { id, branchId: f.branch.id });
  const use = (advanceId: string, salesOrderId: string) => runFinancialTransaction(tx => putDepositOnOrder(tx, { advanceId, salesOrderId, userId: f.admin.id, requestId: randomUUID() }));
  /** The records a piece of work asks to be sent again, as "entity:id". */
  async function changesAfter(work: () => Promise<unknown>) {
    const last = (await f.db.syncChange.aggregate({ _max: { seq: true } }))._max.seq ?? 0n;
    await work();
    return (await f.db.syncChange.findMany({ where: { seq: { gt: last } } })).map(row => `${row.entity}:${row.entityId}`);
  }

  it('gives the same rows and invoices as the PC list', async () => {
    const sale = await f.order('CONFIRMED', '500'), draft = await f.order('DRAFT', '90'), gone = await f.order('CONFIRMED', '40');
    await f.receive('200', { salesOrderId: sale.id }); await f.receive('100'); await f.receive('895000', { currency: 'LBP' });
    await f.deliver(gone);
    await f.receive('30', { customerId: await f.customer('Someone else') });
    const page = await listDeposits(f.db, f.admin.id, f.scope, { status: 'ALL', customerId: f.customerId, page: 1, pageSize: 100 });
    const found = await mine();
    expect(found.rows).toHaveLength(3);
    expect(found.rows).toEqual(page.items);
    expect(found.invoices.map(item => [item.id, item.balance]).sort()).toEqual([[sale.id, '300.00'], [draft.id, '90.00']].sort());
    expect(found.invoices).toEqual(await depositInvoices(f.db, f.admin.id, f.scope, f.customerId));
  });

  it('gives empty lists for a customer with nothing', async () => {
    expect(await mine(await f.customer())).toEqual({ rows: [], invoices: [] });
  });

  it('keeps every held deposit and only the 50 newest finished ones', async () => {
    const day = (value: string) => new Date(`${value}T00:00:00Z`);
    const base = { branchId: f.branch.id, customerId: f.customerId, currency: 'USD' as const, exchangeRate: '1', requestFingerprint: 'x', createdById: f.admin.id };
    const held = [0, 1, 2].map(() => ({ ...base, id: randomUUID(), amountReceived: '10', baseUsd: '10', businessDate: day('2025-01-05'), requestId: randomUUID() }));
    const finished = Array.from({ length: 60 }, (_, i) => ({ ...base, id: randomUUID(), amountReceived: '10', baseUsd: '10', businessDate: day(i < 10 ? '2026-01-01' : '2026-02-01'), requestId: randomUUID() }));
    for (const row of [...held, ...finished]) {
      const { id } = await f.db.payment.create({ data: { branchId: f.branch.id, customerId: f.customerId, totalAmount: '10', baseAmount: '10', currency: 'USD', exchangeRate: '1', paymentDate: row.businessDate,
        paymentMethod: 'OTHER', createdById: f.admin.id, idempotencyKey: randomUUID(), treasuryExcludedReason: 'CUSTOMER_IMPORT', ...(finished.includes(row) ? { voidedAt: new Date(), voidedById: f.admin.id, voidReason: 'Synthetic' } : {}) } });
      await f.db.customerAdvance.create({ data: { ...row, paymentId: id } });
    }
    const { rows } = await mine();
    expect(rows.filter(row => row.status === 'HELD')).toHaveLength(3);
    const old = rows.filter(row => row.status === 'VOIDED');
    expect([old.length, new Set(old.map(row => row.date))]).toEqual([50, new Set(['2026-02-01'])]);
  });

  it('puts them on the customer record', async () => {
    await f.receive('200');
    const record = await buildSyncRecord({ entity: 'customer', entityId: f.customerId, branchId: f.branch.id }, f.scope);
    const { deposits } = (record as unknown as { data: { deposits: CustomerDeposits } }).data;
    expect(deposits).toEqual(await mine());
    expect(deposits.rows[0]).toMatchObject({ amount: '200.00', status: 'HELD' });
  });

  it('re-sends the order and the customer when a deposit is used on it or removed from it', async () => {
    const sale = await f.order('CONFIRMED', '500'), deposit = await f.receive('200');
    // Part paid already, so the second deposit changes no status that would re-send the order anyway.
    await f.receive('100', { salesOrderId: sale.id });
    const both = [`sales_order:${sale.id}`, `customer:${f.customerId}`];
    expect(await changesAfter(() => use(deposit.id, sale.id))).toEqual(expect.arrayContaining(both));
    expect(await changesAfter(() => runFinancialTransaction(tx => releaseDeposits(tx, { advanceId: deposit.id, userId: f.admin.id, reason: 'Synthetic' })))).toEqual(expect.arrayContaining(both));
  });

  it('re-sends the customer when the order is delivered', async () => {
    const sale = await f.order('CONFIRMED', '500');
    expect(await changesAfter(() => f.deliver(sale))).toContain(`customer:${f.customerId}`);
  });

  it('re-sends the customer when a deposit cheque clears', async () => {
    const deposit = await f.receiveCheque('40');
    const cheque = await f.db.cheque.findUniqueOrThrow({ where: { paymentId: deposit.paymentId! } });
    const decide = (action: 'DEPOSIT' | 'CLEAR') => runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.admin.id, chequeId: cheque.id, action, businessDate: f.today,
      ...(action === 'DEPOSIT' ? { bankBoxId: f.bankUsd.id } : {}) } as never));
    await decide('DEPOSIT');
    expect((await mine()).rows[0]!.can.cancel).toBe(false);
    expect(await changesAfter(() => decide('CLEAR'))).toContain(`customer:${f.customerId}`);
    expect((await mine()).rows[0]!.can.cancel).toBe(true);
  });

  it('sends every customer with deposits or open orders once, for phones already in use', async () => {
    const sale = await f.order('CONFIRMED', '500'); await f.receive('200', { salesOrderId: sale.id });
    const waiting = await f.customer('Waiting for delivery'); await f.order('CONFIRMED', '50', waiting);
    const nothing = await f.customer('Nothing');
    const sql = readFileSync('backend/prisma/migrations/20261229100000_phone_deposits/migration.sql', 'utf8').split('-- First send')[1]!;
    const sent = await changesAfter(() => f.db.$transaction(sql.slice(sql.indexOf('\n')).split(';').filter(part => part.trim()).map(part => f.db.$executeRawUnsafe(part))));
    expect(sent).toEqual(expect.arrayContaining([`customer:${f.customerId}`, `customer:${waiting}`, `sales_order:${sale.id}`]));
    expect(sent).not.toContain(`customer:${nothing}`);
    expect(new Set(sent).size).toBe(sent.length);
  });
});
