import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {TreasuryService} from '../treasury/treasury.service';

type Fixture={branchId:string;actorId:string;cashUsdId:string};
async function sale(tx:Prisma.TransactionClient,f:Fixture,customerId:string,total:string,paid:string){
  return tx.salesOrder.create({data:{branchId:f.branchId,customerId,orderNumber:randomUUID(),salesChannel:'SHOP_DIRECT',orderDate:new Date('2027-01-10'),fulfillmentStatus:'DELIVERED',itemsSubtotal:total,totalAmount:total,paidAmount:paid,remainingAmount:new Prisma.Decimal(total).minus(paid),baseSubtotal:total,baseTotalAmount:total,basePaidAmount:paid,baseRemainingAmount:new Prisma.Decimal(total).minus(paid),createdById:f.actorId}});
}
function returnData(f:Fixture,customerId:string,salesOrderId:string,method:'CASH_OUT'|'STORE_CREDIT'){
  return {branchId:f.branchId,customerId,salesOrderId,returnNumber:randomUUID(),sequence:1,returnDate:new Date('2027-01-15'),reason:'Returned item / مرتجع',windowDaysSnapshot:14,returnDeadlineSnapshot:new Date('2027-01-24'),currency:'USD' as const,exchangeRate:'1',subtotalExVat:'20',vatAmount:'0',totalIncVat:'20',baseSubtotalExVat:'20',baseVatAmount:'0',baseTotalIncVat:'20',receivableReliefAmount:'0',baseReceivableReliefAmount:'0',refundableAmount:'20',baseRefundableAmount:'20',refundMethod:method,idempotencyKey:randomUUID(),requestFingerprint:randomUUID(),processedById:f.actorId,processedByName:'Accounting admin',processedByUsername:'accounting'};
}
async function net(tx:Prisma.TransactionClient,code:string){return (await tx.journalLine.findMany({where:{account:{code}}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}

describe.runIf(accountingDbEnabled)('stored return and store-credit ownership',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it.each(['CASH_OUT','STORE_CREDIT'] as const)('posts the saved %s disposition once without a second voucher effect',async method=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Return customer',phone:randomUUID(),createdBy:f.actorId}});
      const order=await sale(tx,f,customer.id,'100','100');
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,salesOrderId:order.id,sourceSnapshot:{orderNumber:order.orderNumber},totalAmount:'100',baseAmount:'100',paymentDate:new Date('2027-01-10'),paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});await captureAccountingTransaction(tx);
      const returned=await tx.salesReturn.create({data:returnData(f,customer.id,order.id,method)});
      if(method==='CASH_OUT'){
        const refund=await tx.cashRefund.create({data:{branchId:f.branchId,customerId:customer.id,salesReturnId:returned.id,amount:'20',baseAmount:'20',currency:'USD',exchangeRate:'1',processedById:f.actorId,processedByName:'Accounting admin',processedByUsername:'accounting',reason:'Refund'}});
        await TreasuryService.refund(tx,refund,'2027-01-15',f.cashUsdId);
        await captureAccountingTransaction(tx);
        expect(await net(tx,'530010')).toBe('80.00');expect(await net(tx,'701000')).toBe('-80.00');expect(await net(tx,'411111')).toBe('0.00');
        const reversal=await tx.salesReturn.create({data:{...returnData(f,customer.id,order.id,method),sequence:2,reversesReturnId:returned.id,subtotalExVat:'-20',totalIncVat:'-20',baseSubtotalExVat:'-20',baseTotalIncVat:'-20',refundableAmount:'-20',baseRefundableAmount:'-20',cashRefundRecovered:false,cashRefundNote:'Cash not recovered / لم يسترد النقد'}});
        await TreasuryService.reverseRefund(tx,refund,reversal.id,f.actorId,false,'Unrecovered refund / رد غير مسترد');
        await captureAccountingTransaction(tx);
        expect(await net(tx,'530010')).toBe('80.00');expect(await net(tx,'428001')).toBe('20.00');expect(await net(tx,'701000')).toBe('-100.00');
      }else{
        const credit=await tx.customerCredit.create({data:{branchId:f.branchId,customerId:customer.id,salesReturnId:returned.id,issuedAmount:'20',baseAmount:'20',currency:'USD',exchangeRate:'1',issuedById:f.actorId,issuedByName:'Accounting admin',issuedByUsername:'accounting',reason:'Store credit'}});
        await captureAccountingTransaction(tx);
        expect(await net(tx,'419110')).toBe('-20.00');expect(await net(tx,'530010')).toBe('100.00');expect(await net(tx,'701000')).toBe('-80.00');
        const next=await sale(tx,f,customer.id,'20','0');
        const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,sourceSalesOrderId:next.id,description:'Next sale',originalAmount:'20',baseOriginalAmount:'20',recognitionDate:new Date('2027-01-15'),dueDate:new Date('2027-02-01'),createdById:f.actorId}});
        await tx.salesOrder.update({where:{id:next.id},data:{debtId:debt.id}});
        await tx.customerCreditApplication.create({data:{customerCreditId:credit.id,customerId:customer.id,salesOrderId:next.id,debtId:debt.id,amount:'20',baseAmount:'20',exchangeRate:'1',idempotencyKey:randomUUID(),requestFingerprint:randomUUID(),appliedAt:new Date(),appliedById:f.actorId,appliedByName:'Accounting admin',appliedByUsername:'accounting',reason:'Use store credit'}});
        await captureAccountingTransaction(tx);
        expect(await net(tx,'419110')).toBe('0.00');expect(await net(tx,'411111')).toBe('0.00');expect(await net(tx,'530010')).toBe('100.00');
      }
    },true);
  });
});
