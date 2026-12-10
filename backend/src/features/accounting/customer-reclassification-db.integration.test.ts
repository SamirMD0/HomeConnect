import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {TreasuryService} from '../treasury/treasury.service';
import {CustomerBranchTransferService} from '../customers/customer-branch-transfer.service';

async function net(tx:Prisma.TransactionClient,code:string,branchId:string){return (await tx.journalLine.findMany({where:{account:{code},branchId}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
describe.runIf(accountingDbEnabled)('immutable customer reclassification',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('moves only the remaining receivable to another branch and preserves historical cash and revenue',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const destination=await tx.branch.create({data:{code:randomUUID(),name:randomUUID(),createdById:f.actorId}});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Moving customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Obligation',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:new Date('2027-01-10'),dueDate:new Date('2027-02-01'),createdById:f.actorId}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'20',baseAmount:'20',paymentDate:new Date('2027-01-10'),paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'20',paymentAmount:'20'}});
      await captureAccountingTransaction(tx);
      const history=await tx.journalLine.findMany({orderBy:{id:'asc'}});
      const mover=await tx.user.create({data:{username:randomUUID(),fullName:'Moving admin',password:'unused synthetic account',role:'ADMIN'}});
      await CustomerBranchTransferService.moveInTransaction(tx,{customerId:customer.id,toBranchId:destination.id,actor:{userId:mover.id,role:'ADMIN'}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'411111',f.branchId)).toBe('0.00');expect(await net(tx,'411111',destination.id)).toBe('80.00');
      expect(await net(tx,'530010',f.branchId)).toBe('20.00');expect(await net(tx,'530010',destination.id)).toBe('0.00');
      expect(await net(tx,'701000',f.branchId)).toBe('-100.00');expect(await net(tx,'701000',destination.id)).toBe('0.00');
      expect(await tx.journalLine.findMany({where:{id:{in:history.map(row=>row.id)}},orderBy:{id:'asc'}})).toEqual(history);
      expect((await tx.journalEntry.findFirstOrThrow({where:{sourceType:'DEBT',sourceId:debt.id},orderBy:{sourceRevision:'desc'}})).createdById).toBe(mover.id);
      await tx.debt.update({where:{id:debt.id},data:{status:'OVERDUE'}});await captureAccountingTransaction(tx);
      expect(await net(tx,'411111',destination.id)).toBe('80.00');expect(await net(tx,'701000',f.branchId)).toBe('-100.00');
    },true);
  });
  it.each(['ADD','KEEP_ONLY'] as const)('reclassifies a stored %s merge without changing previously earned revenue',async balance=>{
    await withAccountingFixture(async(tx,f)=>{
      const from=await tx.customer.create({data:{branchId:f.branchId,name:'Same customer',phone:randomUUID(),createdBy:f.actorId}});
      const keep=await tx.customer.create({data:{branchId:f.branchId,name:'Same customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:from.id,description:'Existing balance',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:new Date('2027-01-10'),dueDate:new Date('2027-02-01'),createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      const original=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'DEBT',sourceId:debt.id},include:{lines:true}});
      if(balance==='KEEP_ONLY')await tx.debt.update({where:{id:debt.id},data:{status:'CANCELLED',cancelledAt:new Date(),cancelledById:f.actorId,cancelReason:'Merged duplicate'}});
      await tx.$executeRawUnsafe("SET LOCAL homeconnect.customer_merge = 'on'");
      await tx.debt.update({where:{id:debt.id},data:{customerId:keep.id}});
      await tx.customer.update({where:{id:from.id},data:{deletedAt:new Date()}});
      await tx.$executeRawUnsafe("SET LOCAL homeconnect.customer_merge = 'off'");
      await tx.activityLog.create({data:{branchId:f.branchId,userId:f.actorId,action:'CUSTOMER_MERGED',entityType:'Customer',entityId:keep.id,details:{mergedCustomerId:from.id,balance,cancelledDebtIds:balance==='KEEP_ONLY'?[debt.id]:[]}}});
      await captureAccountingTransaction(tx);
      const lines=await tx.journalLine.findMany({where:{account:{code:'411111'}}});
      const party=(id:string)=>lines.filter(row=>row.customerId===id).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);
      expect(party(from.id)).toBe('0.00');expect(party(keep.id)).toBe(balance==='ADD'?'100.00':'0.00');
      expect(await net(tx,'701000',f.branchId)).toBe('-100.00');
      expect((await tx.journalEntry.findUniqueOrThrow({where:{id:original.id},include:{lines:true}}))).toEqual(original);
    },true);
  });
});
