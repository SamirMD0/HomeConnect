import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {TreasuryService} from '../treasury/treasury.service';
import {decideIncomingCheque} from '../treasury/cheques';

async function net(tx:Prisma.TransactionClient,code:string){return (await tx.journalLine.findMany({where:{account:{code}}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
describe.runIf(accountingDbEnabled)('active ledger cheque bridge',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it.each(['CLEAR','BOUNCE'] as const)('reconciles the collect/clearing wallet through %s',async action=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Cheque customer',phone:randomUUID(),createdBy:f.actorId}});
      const bank=await tx.cashBox.create({data:{branchId:f.branchId,name:'Bank',kind:'BANK',currency:'USD'}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Cheque obligation',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:new Date('2027-01-10'),dueDate:new Date('2027-02-01'),createdById:f.actorId}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'100',baseAmount:'100',paymentDate:new Date('2027-01-10'),paymentMethod:'CHECK',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{cheque:{number:randomUUID(),bankName:'Bank',partyName:'Customer',issueDate:'2027-01-10',dueDate:'2027-01-15'}});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'100',paymentAmount:'100'}});
      await captureAccountingTransaction(tx);
      const cheque=await tx.cheque.findUniqueOrThrow({where:{paymentId:payment.id}});
      expect(await net(tx,'540010')).toBe('100.00');expect(await net(tx,'411111')).toBe('0.00');
      await decideIncomingCheque(tx,{branchId:f.branchId,userId:f.actorId,chequeId:cheque.id,businessDate:'2027-01-15',action:'DEPOSIT',bankBoxId:bank.id});await captureAccountingTransaction(tx);
      expect(await net(tx,'540010')).toBe('0.00');expect(await net(tx,'540003')).toBe('100.00');expect((await tx.cashBox.findUniqueOrThrow({where:{id:cheque.walletBoxId!}})).balance.toFixed(2)).toBe('100.00');
      await decideIncomingCheque(tx,{branchId:f.branchId,userId:f.actorId,chequeId:cheque.id,businessDate:'2027-01-15',action,reason:'Bank decision / قرار المصرف'});await captureAccountingTransaction(tx);
      expect(await net(tx,'540010')).toBe('0.00');expect(await net(tx,'540003')).toBe('0.00');
      expect(await net(tx,'512110')).toBe(action==='CLEAR'?'100.00':'0.00');expect(await net(tx,'411111')).toBe(action==='CLEAR'?'0.00':'100.00');
    },true);
  });
});
