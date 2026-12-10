import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';

async function engine() {
  expect(existsSync('backend/src/features/accounting/accounting.service.ts'), 'the accounting posting engine must exist').toBe(true);
  return import('./accounting.service.js');
}
function source(f: { actorId: string; branchId: string; cashUsdId: string }, amount='10', key=randomUUID()) {
  return { sourceType: 'ENGINE_TEST', sourceId: key, sourceEvent: 'STATE', captureKey: randomUUID(), businessDate: '2027-01-15', createdById: f.actorId, memo: 'Test receipt / قبض تجريبي',
    lines: [
      { accountKey: 'CASH_ON_HAND_USD', side: 'DEBIT' as const, amountUsd: amount, nativeAmount: amount, currency: 'USD' as const, exchangeRate: '1', branchId: f.branchId, cashBoxId: f.cashUsdId, description: 'Money received / مبلغ مقبوض' },
      { accountKey: 'OWNER_CAPITAL', side: 'CREDIT' as const, amountUsd: amount, nativeAmount: amount, currency: 'USD' as const, exchangeRate: '1', branchId: f.branchId, description: 'Capital / رأس مال' },
    ] };
}
describe.runIf(accountingDbEnabled)('stored-source accounting engine', () => {
  it('durably captures while OFF without allocating a journal number', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const event = await AccountingService.capture(tx,source(f));
      expect(await tx.accountingEvent.findUnique({ where: { id: event.id } })).not.toBeNull();
      expect(await AccountingService.post(tx,{ id: event.id })).toMatchObject({ status: 'OFF' });
      expect(await tx.journalEntry.count()).toBe(0);
      expect(await tx.journalSequence.count()).toBe(0);
    });
  });
  it('posts once from the saved snapshot and replays without changing its yearly sequence', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const input = source(f);
      const event = await AccountingService.capture(tx,input);
      const first = await AccountingService.post(tx,{ id: event.id });
      const second = await AccountingService.post(tx,{ id: event.id });
      expect(first).toMatchObject({ status: 'POSTED' });
      expect(second.entryIds).toEqual(first.entryIds);
      expect(await tx.journalEntry.count({ where: { eventId: event.id } })).toBe(1);
      expect((await tx.journalSequence.findUniqueOrThrow({ where: { year: 2027 } })).lastNumber).toBe(2);
      expect((await tx.journalEntry.findFirstOrThrow({ where: { eventId: event.id } })).number).toBe('JV-2027-000002');
      expect((await AccountingService.capture(tx,input)).id).toBe(event.id);
      const roles=await tx.$queryRaw<Array<{key:string|null}>>`SELECT to_jsonb(l)->>'accountSystemKey' AS key FROM journal_lines l WHERE "entryId"=${first.entryIds[0]}::uuid ORDER BY position`;
      expect(roles.map(row=>row.key)).toEqual(['CASH_ON_HAND_USD','OWNER_CAPITAL']);
    },true);
  });
  it('appends an exact reversal and replacement in the first later open month', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const input = source(f);
      const first = await AccountingService.capture(tx,input);
      const [original] = (await AccountingService.post(tx,{ id: first.id })).entryIds;
      await tx.accountingPeriod.update({ where: { year_month: { year: 2027, month: 1 } }, data: { status: 'CLOSED', closedAt: new Date(), closedById: f.actorId } });
      const changed = await AccountingService.capture(tx,{ ...source(f,'12',input.sourceId), businessDate: '2027-01-31' });
      await AccountingService.post(tx,{ id: changed.id });
      const entries = await tx.journalEntry.findMany({ where: { eventId: changed.id }, include: { lines: true }, orderBy: { number: 'asc' } });
      expect(entries.map(row => row.kind)).toEqual(['REVERSAL','AUTO']);
      expect(entries[0].reversalOfId).toBe(original);
      expect(entries.every(row => row.entryDate.toISOString().startsWith('2027-02-01'))).toBe(true);
      expect((await tx.journalEntry.findUniqueOrThrow({ where: { id: original } })).entryDate.toISOString().startsWith('2027-01-15')).toBe(true);
      expect(entries[0].lines.map(row => [row.side,row.amountUsd.toFixed(2)])).toEqual([['CREDIT','10.00'],['DEBIT','10.00']]);
      expect(await tx.journalLine.count({ where: { entryId: original } })).toBe(2);
    },true);
  });
  it('refuses reusing a capture key for different stored effects', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const input=source(f);
      await AccountingService.capture(tx,input);
      await expect(AccountingService.capture(tx,{...input,lines:source(f,'12').lines})).rejects.toThrow(/different|مختلف/);
    });
  });
  it('keeps zero-cent native receipt lines and the account mapping frozen at capture', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const input=source(f);
      const event=await AccountingService.capture(tx,{...input,lines:[
        {...input.lines[0],accountKey:'CASH_ON_HAND_LBP',cashBoxId:f.cashLbpId,currency:'LBP',nativeAmount:'1',amountUsd:'0',exchangeRate:'90000'},
        {...input.lines[1],accountKey:'CUSTOMER_ADVANCES',currency:'LBP',nativeAmount:'1',amountUsd:'0',exchangeRate:'90000'},
      ]});
      const bank=await tx.postingRule.findUniqueOrThrow({where:{systemKey:'BANK_LBP'}});
      await tx.postingRule.update({where:{systemKey:'CASH_ON_HAND_LBP'},data:{accountId:bank.accountId}});
      const posted=await AccountingService.post(tx,{id:event.id});
      const lines=await tx.journalLine.findMany({where:{entryId:posted.entryIds[0]},include:{account:true},orderBy:{position:'asc'}});
      expect(lines.map(row=>[row.account.code,row.amountUsd.toFixed(2),row.nativeAmount.toFixed(0)])).toEqual([['530011','0.00','1'],['419101','0.00','1']]);
    },true);
  });
  it('posts only the delta against an opening-absorbed source and creates periods on demand', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const input=source(f,'12');
      const event=await AccountingService.capture(tx,{...input,businessDate:'2028-03-15',beforeLines:source(f,'10').lines});
      const posted=await AccountingService.post(tx,{id:event.id});
      const lines=await tx.journalLine.findMany({where:{entryId:{in:posted.entryIds}}});
      const delta=lines.filter(row=>row.cashBoxId===f.cashUsdId).reduce((sum,row)=>sum+(row.side==='DEBIT'?1:-1)*Number(row.amountUsd),0);
      expect(delta).toBe(2);
      expect(await tx.accountingPeriod.findUnique({where:{year_month:{year:2028,month:3}}})).toMatchObject({status:'OPEN'});
    },true);
  });
  it('does not reverse an absorbed opening balance individually before startDate', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      const event = await AccountingService.capture(tx,{ ...source(f), businessDate: '2026-12-31' });
      // Captured before the opening was posted, so its effect is inside the opening.
      await tx.accountingSettings.update({ where: { id: 1 }, data: { enabledAt: (await tx.accountingEvent.findUniqueOrThrow({ where: { id: event.id } })).capturedAt } });
      expect(await AccountingService.post(tx,{ id: event.id })).toMatchObject({ status: 'OPENING_ABSORBED', entryIds: [] });
      expect(await tx.journalEntry.count()).toBe(1);
    },true);
  });
  it('posts a back-dated event captured after the opening on the start date', async () => {
    const { AccountingService } = await engine();
    await withAccountingFixture(async (tx,f) => {
      await tx.accountingSettings.update({ where: { id: 1 }, data: { enabledAt: new Date('2000-01-01T00:00:00Z') } });
      const event = await AccountingService.capture(tx,{ ...source(f), businessDate: '2026-12-31' });
      const result = await AccountingService.post(tx,{ id: event.id });
      expect(result.status).toBe('POSTED');
      const entry = await tx.journalEntry.findUniqueOrThrow({ where: { id: result.entryIds[0] } });
      expect(entry.entryDate.toISOString().slice(0,10)).toBe('2027-01-01');
    },true);
  });
  it('rolls back the business source and captured event when accounting is unbalanced', async () => {
    const { AccountingService } = await engine();
    const marker = randomUUID();
    await expect(withAccountingFixture(async (tx,f) => {
      await tx.customer.create({ data: { name: marker, phone: marker, branchId: f.branchId, createdBy: f.actorId } });
      const input = source(f);
      const event = await AccountingService.capture(tx,{ ...input, lines: [input.lines[0],{ ...input.lines[1], amountUsd: '8', nativeAmount: '8' }] });
      await AccountingService.post(tx,{ id: event.id });
    },true)).rejects.toThrow(/0.05/);
    const db = new PrismaClient();
    try { expect(await db.customer.count({ where: { name: marker } })).toBe(0); } finally { await db.$disconnect(); }
  });
});
