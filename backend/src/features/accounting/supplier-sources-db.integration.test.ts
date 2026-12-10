import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {ledgerAccountId} from './chart-seed';
import {BranchStockService} from '../inventory/branch-stock.service';
import {postSupplierReceiving} from '../inventory/receiving/supplier-receivings.service';
import {currentGrniExact} from './supplier-values';
import {SourceContext} from './source-context';

async function net(tx:Prisma.TransactionClient,code:string){return (await tx.journalLine.findMany({where:{account:{code}}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
describe.runIf(accountingDbEnabled)('stored supplier invoice ownership',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('holds an invoice without receiving in GRNI and reverses a removed invoice without stock movement',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const supplier=await tx.supplier.create({data:{branchId:f.branchId,name:'Supplier',phone:randomUUID(),createdById:f.actorId}});
      const invoice=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,type:'SUPPLIER_DEBT',direction:'INCREASE_OWED',amount:'100',baseAmount:'100',description:'Goods not yet received',transactionDate:new Date('2027-01-10'),createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370002')).toBe('100.00');expect(await net(tx,'401101')).toBe('-100.00');expect(await net(tx,'370001')).toBe('0.00');
      const original=await tx.journalEntry.findFirstOrThrow({where:{sourceType:'SUPPLIER_TRANSACTION',sourceId:invoice.id}});
      await tx.supplierTransaction.update({where:{id:invoice.id},data:{status:'REMOVED',removedAt:new Date(),removedById:f.actorId,removedReason:'Bill removed'}});await captureAccountingTransaction(tx);
      expect(await net(tx,'370002')).toBe('0.00');expect(await net(tx,'401101')).toBe('0.00');expect(await tx.journalEntry.count({where:{reversalOfId:original.id}})).toBe(1);
    },true);
  });
  it('posts a non-stock manual invoice to its saved expense mapping including non-reclaimable VAT',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const supplier=await tx.supplier.create({data:{branchId:f.branchId,name:'Service supplier',phone:randomUUID(),createdById:f.actorId}});
      const invoice=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,type:'SUPPLIER_DEBT',direction:'INCREASE_OWED',amount:'111',baseAmount:'111',description:'Non-stock service',transactionDate:new Date('2027-01-10'),createdById:f.actorId}});
      await tx.supplierPurchaseLine.create({data:{supplierTransactionId:invoice.id,kind:'MANUAL',description:'Non-stock service',lineTotal:'100',baseLineTotal:'100',taxRateSnapshot:'11',unitPriceExVat:'100',vatAmount:'11',lineTotalIncVat:'111',priceIncludesVat:false,ledgerAccountId:ledgerAccountId('673900'),position:0}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'673900')).toBe('111.00');expect(await net(tx,'401101')).toBe('-111.00');expect(await net(tx,'370002')).toBe('0.00');expect(await net(tx,'370001')).toBe('0.00');
    },true);
  });
  it('retains both native sides of a one-LBP zero-USD invoice',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const supplier=await tx.supplier.create({data:{branchId:f.branchId,name:'LBP supplier',phone:randomUUID(),createdById:f.actorId}});
      const invoice=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,type:'SUPPLIER_DEBT',direction:'INCREASE_OWED',amount:'1',currency:'LBP',exchangeRate:'90000',baseAmount:'0',description:'One LBP invoice',transactionDate:new Date('2027-01-10'),createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      const lines=await tx.journalLine.findMany({where:{entry:{sourceType:'SUPPLIER_TRANSACTION',sourceId:invoice.id}}});
      expect(lines.map(row=>[row.side,row.amountUsd.toFixed(2),row.currency,row.nativeAmount.toFixed(0)])).toEqual([['DEBIT','0.00','LBP','1'],['CREDIT','0.00','LBP','1']]);
    },true);
  });
  it('allocates an adjusted unreceived mixed invoice without creating a negative goods asset',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const supplier=await tx.supplier.create({data:{branchId:f.branchId,name:'Mixed supplier',phone:randomUUID(),createdById:f.actorId}});
      const product=await tx.product.create({data:{sku:randomUUID(),name:'Not yet received',model:'SYNTHETIC',createdById:f.actorId}});
      const invoice=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,type:'SUPPLIER_DEBT',direction:'INCREASE_OWED',amount:'50',baseAmount:'50',description:'Discounted mixed bill',amountOverride:true,amountOverrideReason:'Supplier discount',transactionDate:new Date('2027-01-10'),createdById:f.actorId}});
      await tx.supplierPurchaseLine.create({data:{supplierTransactionId:invoice.id,kind:'MANUAL',description:'Service',lineTotal:'100',baseLineTotal:'100',taxRateSnapshot:'0',unitPriceExVat:'100',vatAmount:'0',lineTotalIncVat:'100',position:0}});
      await tx.supplierPurchaseLine.create({data:{supplierTransactionId:invoice.id,kind:'PRODUCT',productId:product.id,description:'Goods',quantity:1,unitPrice:'10',baseUnitPrice:'10',lineTotal:'10',baseLineTotal:'10',taxRateSnapshot:'0',unitPriceExVat:'10',vatAmount:'0',lineTotalIncVat:'10',position:1}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370002')).toBe('4.55');expect(await net(tx,'626991')).toBe('45.45');expect(await net(tx,'401101')).toBe('-50.00');expect(await net(tx,'370001')).toBe('0.00');
    },true);
  });
  it('posts a purchase-price difference to COGS, then reclassifies it when a saved inventory cost adjustment exists',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const grniBaseline=await currentGrniExact(new SourceContext(tx,[]));
      const supplier=await tx.supplier.create({data:{branchId:f.branchId,name:'Price difference supplier',phone:randomUUID(),createdById:f.actorId}});
      const product=await tx.product.create({data:{sku:randomUUID(),name:'Received item',model:'SYNTHETIC',trackStock:true,createdById:f.actorId}});
      await BranchStockService.open(tx,{productId:product.id,branchId:f.branchId,userId:f.actorId,quantity:0,reason:'Synthetic baseline'});
      const receiving=await postSupplierReceiving({supplier:{id:supplier.id,name:supplier.name,isActive:true},referenceNumber:null,note:null,receivedOn:'2027-01-15',userId:f.actorId,items:[{productId:product.id,quantity:1,valuation:{kind:'PURCHASE',costUsd:'100'}}]},tx,{mode:'single',branchIds:[f.branchId]});
      for(const move of await tx.stockMovement.findMany({where:{productId:product.id}}))await tx.stockMovement.update({where:{id:move.id},data:{createdAt:new Date()}});
      const invoice=await tx.supplierTransaction.create({data:{branchId:f.branchId,supplierId:supplier.id,supplierReceivingId:receiving.receivingId,type:'SUPPLIER_DEBT',direction:'INCREASE_OWED',amount:'110',baseAmount:'110',description:'Invoice above receipt cost',transactionDate:new Date('2027-01-15'),createdById:f.actorId}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370001')).toBe('100.00');expect(await net(tx,'370002')).toBe('0.00');expect(await net(tx,'611701')).toBe('10.00');
      await tx.product.update({where:{id:product.id},data:{inventoryValueUsd:'110',averageCostUsd:'110'}});
      await tx.inventoryCostAdjustment.create({data:{productId:product.id,branchId:f.branchId,kind:'COST_ADJUSTMENT',amountUsd:'10',costBasis:'ACTUAL',referenceId:invoice.id,reason:'Saved purchase cost correction',createdById:f.actorId,createdAt:new Date()}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370001')).toBe('110.00');expect(await net(tx,'370002')).toBe('0.00');expect(await net(tx,'611701')).toBe('0.00');expect(await net(tx,'401101')).toBe('-110.00');
      expect((await currentGrniExact(new SourceContext(tx,[]))).minus(grniBaseline).toFixed(6)).toBe('0.000000');
    },true);
  });
});
