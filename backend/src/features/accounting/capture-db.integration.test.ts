import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense, reverseExpense } from '../treasury/expenses';
import { TreasuryService } from '../treasury/treasury.service';
import { recordCurrencyExchange, reverseCurrencyExchange } from '../treasury/currency-exchanges';

async function capture() {
  expect(existsSync('backend/src/features/accounting/capture-transaction.ts'), 'stored source adapters must exist').toBe(true);
  return import('./capture-transaction.js');
}
describe.runIf(accountingDbEnabled)('transactional source capture', () => {
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('covers many zero-value writes with one compact coverage event', async () => {
    const { captureAccountingTransaction }=await capture();
    await withAccountingFixture(async (tx,f) => {
      const ids:string[]=[];
      for(let index=0;index<20;index++){const item=await tx.product.create({data:{sku:randomUUID(),name:`Zero ${index}`,model:'SYNTHETIC',trackStock:true,createdById:f.actorId}});ids.push(item.id);}
      await captureAccountingTransaction(tx);
      const changes=await tx.accountingSourceChange.findMany({where:{sourceType:'products',sourceId:{in:ids}},include:{coveredBy:{include:{event:true}}}});
      expect(new Set(changes.map(change=>change.sourceId))).toEqual(new Set(ids));
      expect(new Set(changes.map(change=>change.coveredBy?.event.sourceType))).toEqual(new Set(['NO_MONETARY_EFFECT']));
      expect(new Set(changes.map(change=>change.coveredBy?.eventId)).size).toBe(1);
      const event=changes[0].coveredBy!.event;
      expect(JSON.stringify(event.snapshot).length).toBeLessThan(20000);
      const targets=(event.snapshot as {sourceSnapshot:{targets:Array<{sourceType:string;sourceId:string}>}}).sourceSnapshot.targets;
      expect(targets.filter(target=>target.sourceType==='PRODUCT_VALUE').map(target=>target.sourceId).sort()).toEqual([...ids].sort());
      expect(await tx.accountingSourceState.count({where:{sourceId:{in:ids}}})).toBe(0);
      expect(await tx.journalEntry.count({where:{eventId:event.id}})).toBe(0);
    },true);
  });
  it('retains monetary decimals above JavaScript safe precision as exact strings', async () => {
    await withAccountingFixture(async (tx,f) => {
      const category=await tx.expenseCategory.create({data:{nameEn:'Precision',nameAr:'دقة',kind:'EXPENSE'}});
      const expense=await tx.expense.create({data:{branchId:f.branchId,categoryId:category.id,categoryKind:'EXPENSE',businessDate:new Date('2027-01-10T00:00:00Z'),amount:'9999999999999999.99',currency:'USD',exchangeRate:'1',baseUsd:'9999999999999999.99',note:'Precision / دقة',requestId:randomUUID(),requestFingerprint:'0'.repeat(64),createdById:f.actorId}});
      const change=await tx.accountingSourceChange.findFirstOrThrow({where:{sourceType:'expenses',sourceId:expense.id}});
      expect(change.after).toMatchObject({amount:'9999999999999999.99',baseUsd:'9999999999999999.99',exchangeRate:'1.000000'});
    });
  });
  it('captures complete stored expense and owner movements, with one journal and immutable reversals', async () => {
    const { captureAccountingTransaction }=await capture();
    await withAccountingFixture(async (tx,f) => {
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'100',businessDate:'2027-01-01'});
      await captureAccountingTransaction(tx);
      const category=await tx.expenseCategory.create({data:{nameEn:'Expense',nameAr:'مصروف',kind:'EXPENSE'}});
      const expense=await recordExpense(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,categoryId:category.id,businessDate:'2027-01-10',amount:'10',currency:'USD',note:'Expense / مصروف',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      const event=await tx.accountingEvent.findFirstOrThrow({where:{sourceType:'EXPENSE',sourceId:expense.id}});
      expect(await tx.journalEntry.count({where:{eventId:event.id}})).toBe(1);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{eventId:event.id},include:{lines:{include:{account:true},orderBy:{position:'asc'}}}});
      expect(entry.lines.map(row=>[row.account.code,row.side,row.amountUsd.toFixed(2)])).toEqual([['626991','DEBIT','10.00'],['530010','CREDIT','10.00']]);
      await reverseExpense(tx,{branchId:f.branchId,userId:f.actorId,expenseId:expense.id,reason:'Wrong bill / فاتورة خاطئة'});
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count({where:{reversalOfId:entry.id}})).toBe(1);
      expect((await tx.cashBox.findUniqueOrThrow({where:{id:f.cashUsdId}})).balance.toFixed(2)).toBe('100.00');
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count({where:{reversalOfId:entry.id}})).toBe(1);
    },true);
  });
  it('keeps pending handovers and rejections out of the ledger and posts only confirmation', async () => {
    const { captureAccountingTransaction }=await capture();
    await withAccountingFixture(async (tx,f) => {
      const custody=await TreasuryService.custody(tx,await tx.user.findUniqueOrThrow({where:{id:f.actorId}}),f.branchId,'USD');
      const category=await tx.expenseCategory.create({data:{nameEn:'Capital',nameAr:'رأس المال',kind:'CAPITAL_IN'}});
      await recordExpense(tx,{branchId:f.branchId,userId:f.actorId,boxId:custody.id,categoryId:category.id,businessDate:'2027-01-01',amount:'100',currency:'USD',note:'Capital / رأس المال',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      const pending=await TreasuryService.transfer(tx,{branchId:f.branchId,userId:f.actorId,fromBoxId:custody.id,toBoxId:f.cashUsdId,amount:'30',businessDate:'2027-01-02',requestId:randomUUID()});
      const before=await tx.journalEntry.count();
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count()).toBe(before);
      await TreasuryService.decideTransfer(tx,{branchId:f.branchId,userId:f.actorId,voucherId:pending.id,decision:'REJECT',reason:'Not received / لم يستلم'});
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count()).toBe(before);
      const accepted=await TreasuryService.transfer(tx,{branchId:f.branchId,userId:f.actorId,fromBoxId:custody.id,toBoxId:f.cashUsdId,amount:'30',businessDate:'2027-01-03',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      await TreasuryService.decideTransfer(tx,{branchId:f.branchId,userId:f.actorId,voucherId:accepted.id,decision:'CONFIRM'});
      await captureAccountingTransaction(tx);
      const event=await tx.accountingEvent.findFirstOrThrow({where:{sourceType:'TREASURY_VOUCHER',sourceId:accepted.id},orderBy:{sourceRevision:'desc'}});
      expect(await tx.journalEntry.count({where:{eventId:event.id}})).toBe(1);
      const lines=await tx.journalLine.findMany({where:{entry:{eventId:event.id}}});
      expect(lines.map(row=>[row.cashBoxId,row.side,row.amountUsd.toFixed(2)])).toEqual([[f.cashUsdId,'DEBIT','30.00'],[custody.id,'CREDIT','30.00']]);
    },true);
  });
  it('posts the two saved exchange legs once, including FX, and reverses them exactly', async()=>{
    const {captureAccountingTransaction}=await capture();
    await withAccountingFixture(async(tx,f)=>{
      await tx.exchangeRate.create({data:{fromCurrency:'USD',toCurrency:'LBP',rate:'90000',effectiveFrom:new Date('2026-01-01'),createdById:f.actorId}});
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'100',businessDate:'2027-01-01'});
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashLbpId,countedBalance:'0',businessDate:'2027-01-01'});
      await captureAccountingTransaction(tx);
      const exchange=await recordCurrencyExchange(tx,{branchId:f.branchId,userId:f.actorId,fromBoxId:f.cashUsdId,toBoxId:f.cashLbpId,fromAmount:'10',toAmount:'990000',businessDate:'2027-01-10',reason:'Saved rate / سعر محفوظ',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'CURRENCY_EXCHANGE',sourceId:exchange.id},include:{lines:{include:{account:true}}}});
      expect(entry.lines.map(row=>[row.account.code,row.side,row.amountUsd.toFixed(2)])).toEqual([['530011','DEBIT','11.00'],['530010','CREDIT','10.00'],['775100','CREDIT','1.00']]);
      await reverseCurrencyExchange(tx,{branchId:f.branchId,userId:f.actorId,exchangeId:exchange.id,reason:'Correction / تصحيح'});
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count({where:{reversalOfId:entry.id}})).toBe(1);
    },true);
  });
  it('turns a count deficit into a staff receivable rather than a cash expense',async()=>{
    const {captureAccountingTransaction}=await capture();
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'100',businessDate:'2027-01-01'});
      await TreasuryService.closeDay(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,businessDate:'2027-01-01',countedBalance:'100'});
      await captureAccountingTransaction(tx);
      const close=await TreasuryService.closeDay(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,businessDate:'2027-01-10',countedBalance:'95',reason:'Missing cash / نقد ناقص'});
      await captureAccountingTransaction(tx);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'TREASURY_VOUCHER',sourceId:close.adjustmentVoucherId!},include:{lines:{include:{account:true}}}});
      expect(entry.lines.map(row=>[row.account.code,row.side,row.amountUsd.toFixed(2)])).toEqual([['530010','CREDIT','5.00'],['428001','DEBIT','5.00']]);
      expect(entry.lines.find(row=>row.account.code==='428001')?.staffUserId).toBe(f.actorId);
    },true);
  });
});
