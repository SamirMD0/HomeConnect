import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { TreasuryService } from './treasury.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';

describe.runIf(treasuryDbEnabled)('Phase 3A bank cheque correction compatibility',()=>{
  let f:TreasuryFixture;const today=()=>todayInBusinessTimezone();
  beforeEach(async()=>{f=await treasuryFixture();await runFinancialTransaction(tx=>TreasuryService.openBox(tx,{branchId:f.branch.id,userId:f.admin.id,boxId:f.bankUsd.id,countedBalance:'1000',businessDate:today()}));},60000);
  afterEach(async()=>{await f?.close();},60000);
  it('corrects an already bank-posted customer CHECK without turning it into a wallet cheque',async()=>{
    const customer=await f.db.customer.create({data:{branchId:f.branch.id,name:'Legacy cheque customer',phone:randomUUID(),createdBy:f.admin.id}});
    const debt=await f.db.debt.create({data:{branchId:f.branch.id,customerId:customer.id,originalAmount:'100',baseOriginalAmount:'100',dueDate:new Date(`${today()}T00:00:00Z`),description:'Legacy debt',createdById:f.admin.id}});
    const payment=await f.db.payment.create({data:{branchId:f.branch.id,customerId:customer.id,totalAmount:'30',baseAmount:'30',paymentMethod:'CHECK',paymentDate:new Date(`${today()}T00:00:00Z`),createdById:f.admin.id,allocations:{create:{debtId:debt.id,amount:'30',paymentAmount:'30'}}}});
    await runFinancialTransaction(tx=>TreasuryService.receive(tx,{branchId:f.branch.id,userId:f.admin.id,sourceType:'CUSTOMER_PAYMENT',sourceId:payment.id,amount:'30',currency:'USD',exchangeRate:'1',method:'CHECK',boxId:f.bankUsd.id,businessDate:today()}));
    await PaymentsService.correctPayment(payment.id,{amount:'35',paymentDate:today(),paymentMethod:'CHECK',reason:'Correct old bank cheque',sourceScreen:'API'},{userId:f.admin.id,role:'ADMIN'},f.scope);
    expect((await f.db.cashBox.findUniqueOrThrow({where:{id:f.bankUsd.id}})).balance.toFixed(2)).toBe('1035.00');
    expect(await f.db.cheque.count({where:{customerId:customer.id}})).toBe(0);
  },60000);
  it('corrects an already bank-posted supplier CHEQUE through its ordinary reversal history',async()=>{
    const supplier=await f.db.supplier.create({data:{branchId:f.branch.id,name:'Legacy cheque supplier',phone:randomUUID(),createdById:f.admin.id}});
    const payment=await f.db.supplierTransaction.create({data:{branchId:f.branch.id,supplierId:supplier.id,type:'SUPPLIER_PAYMENT',direction:'DECREASE_OWED',paymentMethod:'CHEQUE',amount:'30',baseAmount:'30',transactionDate:new Date(`${today()}T00:00:00Z`),description:'Old supplier cheque',createdById:f.admin.id}});
    await runFinancialTransaction(tx=>TreasuryService.pay(tx,{branchId:f.branch.id,userId:f.admin.id,sourceType:'SUPPLIER_PAYMENT',sourceId:payment.id,amount:'30',currency:'USD',exchangeRate:'1',method:'CHEQUE',boxId:f.bankUsd.id,businessDate:today()}));
    await SupplierTransactionsService.update(payment.id,{amount:'35',paymentMethod:'CHEQUE',reason:'Correct old supplier cheque',expectedRevision:0},{userId:f.admin.id,role:'ADMIN'},{},f.scope);
    expect((await f.db.cashBox.findUniqueOrThrow({where:{id:f.bankUsd.id}})).balance.toFixed(2)).toBe('965.00');
    expect(await f.db.cheque.count({where:{supplierId:supplier.id}})).toBe(0);
  },60000);
});
