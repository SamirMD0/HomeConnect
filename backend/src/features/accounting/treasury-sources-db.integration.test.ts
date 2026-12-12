import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {SourceContext} from './source-context';
import {chequeHoldingPosition,voucherPosition} from './treasury-sources';

describe.runIf(accountingDbEnabled)('saved treasury source values',()=>{
  it.each(['DEPOSITED','CLEARED'])('retains collect-to-clearing for %s until the bank voucher clears it',async status=>{
    await withAccountingFixture(async(tx,f)=>{
      const customer=await tx.customer.create({data:{name:'Cheque customer',phone:randomUUID(),branchId:f.branchId,createdBy:f.actorId}});
      const wallet=await tx.cashBox.create({data:{name:'Wallet',branchId:f.branchId,kind:'CHEQUE_WALLET',currency:'USD'}});
      const payment=await tx.payment.create({data:{customerId:customer.id,branchId:f.branchId,totalAmount:'30',baseAmount:'30',exchangeRate:'1',currency:'USD',paymentMethod:'CHECK',paymentDate:new Date('2027-01-10'),createdById:f.actorId}});
      const lines=await chequeHoldingPosition(new SourceContext(tx,[]),{id:randomUUID(),direction:'IN',status,paymentId:payment.id,walletBoxId:wallet.id,customerId:customer.id,amount:'30.00',currency:'USD'},'after');
      expect(lines.map(row=>[row.accountKey,row.side,row.amountUsd,row.cashBoxId])).toEqual([['CHEQUES_IN_CLEARING','DEBIT','30.00',wallet.id],['CHEQUES_TO_COLLECT_USD','CREDIT','30.00',wallet.id]]);
    });
  });
  it.each(['ON_HAND','BOUNCED','RETURNED_TO_CUSTOMER'])('has no deposit position for %s',async status=>{
    await withAccountingFixture(async tx=>expect(await chequeHoldingPosition(new SourceContext(tx,[]),{direction:'IN',status},'after')).toEqual([]));
  });
  it('relieves a written-cheque payable at saved book value and records the clearing FX difference',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const bank=await tx.cashBox.create({data:{name:'Bank',branchId:f.branchId,kind:'BANK',currency:'LBP'}});
      const supplier=await tx.supplier.create({data:{name:'Cheque supplier',phone:randomUUID(),branchId:f.branchId,createdById:f.actorId}});
      const payment=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,type:'SUPPLIER_PAYMENT',direction:'DECREASE_OWED',amount:'900000',currency:'LBP',exchangeRate:'90000',baseAmount:'10',fxDifferenceUsd:'1',description:'Saved book value',paymentMethod:'CHEQUE',transactionDate:new Date('2027-01-10'),createdById:f.actorId}});
      const cheque=await tx.cheque.create({data:{branchId:f.branchId,direction:'OUT',status:'CLEARED',number:randomUUID(),bankName:'Bank',partyName:'Supplier',issueDate:new Date('2027-01-10'),dueDate:new Date('2027-01-10'),duplicateKey:randomUUID(),amount:'900000',currency:'LBP',supplierId:supplier.id,supplierTransactionId:payment.id,createdById:f.actorId}});
      const lines=await voucherPosition(new SourceContext(tx,[]),{status:'POSTED',type:'PAYMENT',sourceType:'CHEQUE_OUT',sourceId:cheque.id,fromBoxId:bank.id,branchId:f.branchId,amount:'900000',currency:'LBP',baseUsd:'12',exchangeRate:'75000'},'after');
      expect(lines.map(row=>[row.accountKey,row.side,row.amountUsd])).toEqual([['SUPPLIER_PAYABLE','DEBIT','9.00'],['BANK_LBP','CREDIT','12.00'],['FX_LOSS','DEBIT','3.00']]);
      expect(await voucherPosition(new SourceContext(tx,[]),{status:'PENDING'},'after')).toEqual([]);
    });
  });
});
