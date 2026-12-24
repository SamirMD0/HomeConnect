import {randomUUID} from 'node:crypto';
import {Prisma,FinancialCorrectionSourceScreen} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {TreasuryService} from '../treasury/treasury.service';
import {recordCustomerAdvance,refundCustomerAdvance} from '../treasury/customer-advances';
import {cancelDeposit,cancelOldPrepaid} from '../treasury/deposits/deposit-refund';
import {PaymentsService} from '../financial/payments/payments.service';

const day=new Date('2027-01-10');
const net=async(tx:Prisma.TransactionClient,code:string)=>{
  const lines=await tx.journalLine.findMany({where:{account:{code}}});
  return lines.reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);
};
describe.runIf(accountingDbEnabled)('customer stored lifecycle accounting',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('recognizes the full prepaid price at delivery, preserves deposits moved onto an invoice, and reverts without cash',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Prepaid customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,kind:'PREPAID_PURCHASE',description:'Prepaid appliance',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      const prepaid=await tx.prepaidPurchase.create({data:{debtId:debt.id}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'30',baseAmount:'30',paymentDate:day,paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      const allocation=await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'30',paymentAmount:'30'}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'701000')).toBe('0.00');expect(await net(tx,'419101')).toBe('-30.00');
      const invoice=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Full handover invoice',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      await tx.paymentAllocation.update({where:{id:allocation.id},data:{debtId:invoice.id}});
      await tx.prepaidPurchase.update({where:{id:prepaid.id},data:{status:'DELIVERED',deliveredAt:day,deliveredById:f.actorId,remainderDebtId:invoice.id,receiptsMovedAt:allocation.createdAt}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'701000')).toBe('-100.00');expect(await net(tx,'411111')).toBe('70.00');expect(await net(tx,'419101')).toBe('0.00');
      await tx.paymentAllocation.update({where:{id:allocation.id},data:{debtId:debt.id}});
      await tx.debt.update({where:{id:invoice.id},data:{status:'CANCELLED',cancelledAt:new Date(),cancelledById:f.actorId,cancelReason:'Delivery reverted'}});
      await tx.prepaidPurchase.update({where:{id:prepaid.id},data:{status:'PENDING',deliveredAt:null,deliveredById:null,remainderDebtId:null,receiptsMovedAt:null}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'701000')).toBe('0.00');expect(await net(tx,'411111')).toBe('0.00');expect(await net(tx,'419101')).toBe('-30.00');
      expect((await tx.cashBox.findUniqueOrThrow({where:{id:f.cashUsdId}})).balance.toFixed(2)).toBe('30.00');
    },true);
  });
  it('pays an advance refund once and releases only the refunded original liability',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Refund customer',phone:randomUUID(),createdBy:f.actorId}});
      const advance=await recordCustomerAdvance(tx,{branchId:f.branchId,userId:f.actorId,customerId:customer.id,amount:'100',currency:'USD',businessDate:'2027-01-10',paymentMethod:'OTHER',boxId:f.cashUsdId,requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      await refundCustomerAdvance(tx,{advanceId:advance.id,customerId:customer.id,branchId:f.branchId,userId:f.actorId,amount:'40',boxId:f.cashUsdId,businessDate:'2027-01-15',reason:'Partial refund / رد جزئي',requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'419101')).toBe('-60.00');expect(await net(tx,'530010')).toBe('60.00');expect(await net(tx,'701000')).toBe('0.00');
    },true);
  });
  it('releases and refunds an invoice deposit without touching revenue',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Invoice deposit customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,description:'Undelivered invoice',originalAmount:'500',baseOriginalAmount:'500',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      const sale=await tx.salesOrder.create({data:{branchId:f.branchId,customerId:customer.id,orderNumber:randomUUID(),salesChannel:'SHOP_DIRECT',orderDate:day,itemsSubtotal:'500',totalAmount:'500',paidAmount:'0',remainingAmount:'500',baseSubtotal:'500',baseTotalAmount:'500',basePaidAmount:'0',baseRemainingAmount:'500',debtId:debt.id,settlement:'DEBT',fulfillmentStatus:'CONFIRMED',createdById:f.actorId}});
      await tx.debt.update({where:{id:debt.id},data:{sourceSalesOrderId:sale.id}});
      const deposit=await recordCustomerAdvance(tx,{branchId:f.branchId,userId:f.actorId,customerId:customer.id,amount:'200',currency:'USD',businessDate:'2027-01-10',paymentMethod:'OTHER',boxId:f.cashUsdId,requestId:randomUUID(),salesOrderId:sale.id});
      await captureAccountingTransaction(tx);
      const revenue=await net(tx,'701000');
      expect([await net(tx,'411111'),await net(tx,'419101'),await net(tx,'530010'),revenue]).toEqual(['300.00','0.00','200.00','-500.00']);
      await cancelDeposit(tx,{advanceId:deposit.id,branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      expect([await net(tx,'411111'),await net(tx,'419101'),await net(tx,'530010'),await net(tx,'701000')]).toEqual(['500.00','0.00','0.00',revenue]);
    },true);
  });
  it('refunds an old prepaid purchase and clears what we owe',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Old prepaid customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,kind:'PREPAID_PURCHASE',description:'Old prepaid appliance',originalAmount:'300',baseOriginalAmount:'300',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      const prepaid=await tx.prepaidPurchase.create({data:{debtId:debt.id}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'100',baseAmount:'100',paymentDate:day,paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'100',paymentAmount:'100'}});
      await captureAccountingTransaction(tx);
      expect([await net(tx,'419101'),await net(tx,'530010'),await net(tx,'701000')]).toEqual(['-100.00','100.00','0.00']);
      await cancelOldPrepaid(tx,{prepaidId:prepaid.id,branchId:f.branchId,userId:f.actorId,boxIds:{USD:f.cashUsdId},requestId:randomUUID()});
      await captureAccountingTransaction(tx);
      expect([await net(tx,'419101'),await net(tx,'530010'),await net(tx,'701000')]).toEqual(['0.00','0.00','0.00']);
    },true);
  });
  it('records imported obligations and synthetic settlements against capital, without cash or revenue',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const imported=await tx.customerImport.create({data:{branchId:f.branchId,fileName:'Synthetic source',fileHash:randomUUID(),columnMapping:{},rows:[],createdById:f.actorId}});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Imported customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{sourceCustomerImportId:imported.id,branchId:f.branchId,customerId:customer.id,description:'Imported opening correction',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      expect((await tx.accountingEvent.findFirstOrThrow({where:{sourceType:'DEBT',sourceId:debt.id}})).kind).toBe('OPENING_CORRECTION');
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'25',baseAmount:'25',paymentDate:day,paymentMethod:'OTHER',treasuryExcludedReason:'CUSTOMER_IMPORT',createdById:f.actorId}});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'25',paymentAmount:'25'}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'411111')).toBe('75.00');expect(await net(tx,'101301')).toBe('-76.00');expect(await net(tx,'530010')).toBe('0.00');expect(await net(tx,'701000')).toBe('0.00');
    },true);
  });
  it('reopens the full delivered prepaid receivable when its original deposit is voided',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      await TreasuryService.openBox(tx,{branchId:f.branchId,userId:f.actorId,boxId:f.cashUsdId,countedBalance:'0',businessDate:'2027-01-01'});
      const customer=await tx.customer.create({data:{branchId:f.branchId,name:'Delivered prepaid customer',phone:randomUUID(),createdBy:f.actorId}});
      const debt=await tx.debt.create({data:{branchId:f.branchId,customerId:customer.id,kind:'PREPAID_PURCHASE',description:'Prepaid appliance',originalAmount:'100',baseOriginalAmount:'100',recognitionDate:day,dueDate:day,createdById:f.actorId}});
      const prepaid=await tx.prepaidPurchase.create({data:{debtId:debt.id}});
      const payment=await tx.payment.create({data:{branchId:f.branchId,customerId:customer.id,totalAmount:'100',baseAmount:'100',paymentDate:day,paymentMethod:'OTHER',createdById:f.actorId}});
      await TreasuryService.receivePayment(tx,payment,{boxId:f.cashUsdId});
      await tx.paymentAllocation.create({data:{paymentId:payment.id,debtId:debt.id,amount:'100',paymentAmount:'100'}});await captureAccountingTransaction(tx);
      await tx.prepaidPurchase.update({where:{id:prepaid.id},data:{status:'DELIVERED',deliveredAt:day,deliveredById:f.actorId}});await captureAccountingTransaction(tx);
      await PaymentsService.voidPayment(payment.id,{reason:'Deposit reversed / عكس العربون',sourceScreen:FinancialCorrectionSourceScreen.API},{userId:f.actorId,role:'ADMIN'},{mode:'single',branchIds:[f.branchId]},{tx});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'411111')).toBe('100.00');expect(await net(tx,'419101')).toBe('0.00');expect(await net(tx,'530010')).toBe('0.00');expect(await net(tx,'701000')).toBe('-100.00');
    },true);
  });
});
