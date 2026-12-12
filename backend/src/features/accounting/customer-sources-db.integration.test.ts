import {randomUUID} from 'node:crypto';
import {Prisma,FinancialCorrectionSourceScreen} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {TreasuryService} from '../treasury/treasury.service';
import {recordCustomerAdvance,applyCustomerAdvance} from '../treasury/customer-advances';
import {PaymentsService} from '../financial/payments/payments.service';

describe.runIf(accountingDbEnabled)('customer recognition ownership',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('recognizes an independent obligation once and uses its saved recognition day',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Independent customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Independent obligation',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:new Date('2027-01-10'),dueDate:new Date('2027-06-01'),createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'DEBT',sourceId:debt.id},include:{lines:{include:{account:true},orderBy:{position:'asc'}}}});
      expect(entry.entryDate.toISOString().slice(0,10)).toBe('2027-01-10');
      expect(entry.lines.map(row=>[row.account.code,row.side,row.amountUsd.toFixed(2),row.customerId])).toEqual([['411111','DEBIT','100.00',customer.id],['701000','CREDIT','100.00',customer.id]]);
      await tx.debt.update({where:{id:debt.id},data:{status:'OVERDUE'}});
      await captureAccountingTransaction(tx);
      expect(await tx.journalEntry.count({where:{sourceType:'DEBT',sourceId:debt.id}})).toBe(1);
    },true);
  });
  it('holds draft receipts, then recognizes the full sale once and applies the held amount',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Draft customer',phone:randomUUID(),createdBy:f.actorId}});
      const sale=await tx.salesOrder.create({data:{branchId:f.branchId,customerId:customer.id,orderNumber:randomUUID(),salesChannel:'SHOP_DIRECT',orderDate:new Date('2027-01-10'),fulfillmentStatus:'DRAFT',itemsSubtotal:'95',deliveryFee:'5',deliveryFeeExVat:'5',deliveryFeeIncVat:'5',totalAmount:'100',paidAmount:'30',remainingAmount:'70',baseSubtotal:'95',baseDeliveryFee:'5',baseTotalAmount:'100',basePaidAmount:'30',baseRemainingAmount:'70',createdById:f.actorId}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,salesOrderId:sale.id,sourceSnapshot:{orderNumber:sale.orderNumber},totalAmount:'30',baseAmount:'30',paymentDate:new Date('2027-01-10'),paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      await captureAccountingTransaction(tx);
      expect(await tx.journalLine.count({where:{account:{code:'701000'}}})).toBe(0);
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,sourceSalesOrderId:sale.id,description:'Linked sale',originalAmount:'70',baseOriginalAmount:'70',recognitionDate:new Date('2027-01-15'),dueDate:new Date('2027-06-01'),createdById:f.actorId}});
      await tx.salesOrder.update({where:{id:sale.id},data:{fulfillmentStatus:'CONFIRMED',debtId:debt.id}});
      await captureAccountingTransaction(tx);
      const entries=await tx.journalEntry.findMany({where:{sourceType:'SALE',sourceId:sale.id},include:{lines:{include:{account:true}}}});
      const lines=entries.flatMap(row=>row.lines);
      const net=(code:string)=>lines.filter(row=>row.account.code===code).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);
      expect(net('701000')).toBe('-95.00');expect(net('713000')).toBe('-5.00');expect(net('411111')).toBe('70.00');expect(net('419101')).toBe('30.00');
      expect(await tx.journalEntry.count({where:{sourceType:'DEBT',sourceId:debt.id}})).toBe(0);
    },true);
  });
  it('releases an applied advance at original carrying value and posts FX separately',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      await tx.exchangeRate.create({data:{fromCurrency:'USD',toCurrency:'LBP',rate:'90000',effectiveFrom:new Date('2026-01-01'),createdById:f.actorId}});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'FX customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Saved obligation rate',originalAmount:'900000',baseOriginalAmount:'9',currency:'LBP',exchangeRate:'100000',recognitionDate:new Date('2027-01-10'),dueDate:new Date('2027-06-01'),createdById:f.actorId}});
      const advance=await recordCustomerAdvance(tx,{branchId:f.branchId,userId:f.actorId,customerId:customer.id,amount:'10',currency:'USD',businessDate:'2027-01-10',paymentMethod:'OTHER',boxId:f.cashUsdId,requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      const [application]=await applyCustomerAdvance(tx,{advanceId:advance.id,customerId:customer.id,branchId:f.branchId,userId:f.actorId,debtId:debt.id,amount:'900000',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'ADVANCE_APPLICATION',sourceId:application.id},include:{lines:{include:{account:true},orderBy:{position:'asc'}}}});
      expect(entry.lines.map(row=>[row.account.code,row.side,row.amountUsd.toFixed(2)])).toEqual([['419101','DEBIT','10.00'],['411111','CREDIT','9.00'],['775100','CREDIT','1.00']]);
      await PaymentsService.voidPayment(advance.paymentId!,{reason:'Funding receipt void / عكس قبض السلفة',sourceScreen:FinancialCorrectionSourceScreen.API},{userId:f.actorId,role:'ADMIN'},{mode:'single',branchIds:[f.branchId]},{tx});
      await captureAccountingTransaction(tx);
      const lines=await tx.journalLine.findMany({include:{account:true}});
      const net=(code:string)=>lines.filter(row=>row.account.code===code).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);
      expect(net('411111')).toBe('9.00');expect(net('419101')).toBe('0.00');expect(net('530010')).toBe('0.00');expect(net('775100')).toBe('0.00');
    },true);
  });
  it('recognizes a whole independent plan on its saved recognition date rather than each due date',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Plan customer',phone:randomUUID(),createdBy:f.actorId}});
      const plan=await tx.installmentPlan.create({data:{branchId:f.branchId,customerId:customer.id,description:'Independent plan',totalAmount:'100',baseTotalAmount:'100',recognitionDate:new Date('2027-01-10'),startDate:new Date('2027-03-01'),installmentCount:2,createdById:f.actorId}});
      const installment=await tx.installment.create({data:{installmentPlanId:plan.id,installmentNumber:1,dueDate:new Date('2027-03-01'),amountDue:'50',baseAmountDue:'50'}});
      await tx.installment.create({data:{installmentPlanId:plan.id,installmentNumber:2,dueDate:new Date('2027-04-01'),amountDue:'50',baseAmountDue:'50'}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'20',baseAmount:'20',paymentDate:new Date('2027-01-15'),paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,installmentId:installment.id,amount:'20',paymentAmount:'20'}});await captureAccountingTransaction(tx);
      const entry=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'PLAN',sourceId:plan.id}});
      expect(entry.entryDate.toISOString().slice(0,10)).toBe('2027-01-10');
      const lines=await tx.journalLine.findMany({where:{account:{code:'411111'}}});
      expect(lines.reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2)).toBe('80.00');
      expect(await tx.journalEntry.count({where:{sourceType:'PLAN',sourceId:plan.id}})).toBe(1);
    },true);
  });
});
