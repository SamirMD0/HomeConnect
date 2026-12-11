import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {BranchStockService,type BranchStockChange} from '../inventory/branch-stock.service';
import {postSupplierReceiving} from '../inventory/receiving/supplier-receivings.service';

async function net(tx:Prisma.TransactionClient,code:string){return (await tx.journalLine.findMany({where:{account:{code}}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
async function productNet(tx:Prisma.TransactionClient,productId:string){return (await tx.journalLine.findMany({where:{account:{code:'370001'},productId}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
async function product(tx:Prisma.TransactionClient,actorId:string){return tx.product.create({data:{sku:randomUUID(),name:'Accounting stock',model:'SYNTHETIC',trackStock:true,createdById:actorId}});}
async function savedChange(tx:Prisma.TransactionClient,input:BranchStockChange){
  const result=await BranchStockService.change(tx,input);
  if(result.movement)await tx.stockMovement.update({where:{id:result.movement.id},data:{createdAt:new Date()}});
  return result;
}
describe.runIf(accountingDbEnabled)('saved inventory postings',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it('posts receipt/GRNI and cumulative saved fulfillment cents, including a saved-cost return',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const item=await product(tx,f.actorId);
      await BranchStockService.open(tx,{productId:item.id,branchId:f.branchId,userId:f.actorId,quantity:0,reason:'Synthetic baseline'});
      await postSupplierReceiving({supplier:null,referenceNumber:null,note:null,receivedOn:'2027-01-15',userId:f.actorId,items:[{productId:item.id,quantity:3,valuation:{kind:'PURCHASE',costUsd:'1000'}}]},tx,{mode:'single',branchIds:[f.branchId]});
      for(const movement of await tx.stockMovement.findMany({where:{productId:item.id}}))await tx.stockMovement.update({where:{id:movement.id},data:{createdAt:new Date()}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370001')).toBe('1000.00');expect(await net(tx,'370002')).toBe('-1000.00');
      const costs=[];
      for(const expected of ['666.67','333.33','0.00']){
        const sold=await savedChange(tx,{productId:item.id,branchId:f.branchId,userId:f.actorId,quantityChange:-1,movementType:'SALE_FULFILLMENT',valuation:{kind:'AVERAGE'},reason:'Saved fulfillment'});
        costs.push(sold.movement!.costUsd!.abs());await captureAccountingTransaction(tx);
        expect(await productNet(tx,item.id)).toBe(expected);
      }
      expect(await net(tx,'611701')).toBe('1000.00');
      await savedChange(tx,{productId:item.id,branchId:f.branchId,userId:f.actorId,quantityChange:1,movementType:'SALE_RETURN_SELLABLE',valuation:{kind:'SAVED',costUsd:costs[0],costBasis:'ACTUAL'},reason:'Saved first-unit return'});await captureAccountingTransaction(tx);
      expect(await productNet(tx,item.id)).toBe('333.33');expect(await net(tx,'611701')).toBe('666.67');
    },true);
  });
  it('matches the rounded six-decimal global value across individually sub-cent products',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const before=(await tx.product.aggregate({_sum:{inventoryValueUsd:true}}))._sum.inventoryValueUsd??new Prisma.Decimal(0);
      for(let index=0;index<2;index++){
        const item=await product(tx,f.actorId);
        await savedChange(tx,{productId:item.id,branchId:f.branchId,userId:f.actorId,quantityChange:1,movementType:'PURCHASE_RECEIPT',valuation:{kind:'PURCHASE',costUsd:'0.004000'},reason:'Fractional source'});await captureAccountingTransaction(tx);
        expect((await tx.accountingInventoryPosition.findUniqueOrThrow({where:{productId:item.id}})).postedUsd.toFixed(2)).toBe('0.00');
      }
      const current=(await tx.product.aggregate({_sum:{inventoryValueUsd:true}}))._sum.inventoryValueUsd!;
      expect(await net(tx,'370001')).toBe(current.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP).minus(before.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP)).toFixed(2));
    },true);
  });
  it('moves unassigned value to a shelf without P&L and uses the configured home branch',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const destination=await tx.branch.create({data:{code:randomUUID(),name:randomUUID(),createdById:f.actorId}});
      const item=await product(tx,f.actorId);
      await savedChange(tx,{productId:item.id,branchId:null,userId:f.actorId,quantityChange:2,movementType:'MANUAL_ADD',valuation:{kind:'PURCHASE',costUsd:'50'},reason:'Unassigned source'});await captureAccountingTransaction(tx);
      const before=await net(tx,'788100');
      await BranchStockService.place(tx,{productId:item.id,branchId:destination.id,userId:f.actorId,quantity:1,idempotencyKey:randomUUID(),reason:'Place one unit'});
      for(const movement of await tx.stockMovement.findMany({where:{productId:item.id,referenceType:'STOCK_PLACEMENT'}}))await tx.stockMovement.update({where:{id:movement.id},data:{createdAt:new Date()}});
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370001')).toBe('50.00');expect(await net(tx,'788100')).toBe(before);
      const lines=await tx.journalLine.findMany({where:{account:{code:'370001'}}});
      const location=(kind:string,branchId:string)=>lines.filter(row=>row.location===kind&&row.branchId===branchId).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);
      expect(location('UNASSIGNED',f.branchId)).toBe('25.00');expect(location('SHELF',destination.id)).toBe('25.00');
    },true);
  });
  it('saves a location movement value at movement time while leaving the average-cost engine unchanged',async()=>{
    await withAccountingFixture(async(tx,f)=>{
      const item=await product(tx,f.actorId);
      await savedChange(tx,{productId:item.id,branchId:null,userId:f.actorId,quantityChange:2,movementType:'MANUAL_ADD',valuation:{kind:'PURCHASE',costUsd:'50'},reason:'Initial unassigned value'});
      const before=await tx.product.findUniqueOrThrow({where:{id:item.id}});
      await BranchStockService.place(tx,{productId:item.id,branchId:f.branchId,userId:f.actorId,quantity:1,idempotencyKey:randomUUID(),reason:'Place one unit'});
      const moves=await tx.$queryRaw<Array<{snapshot:string|null;groupId:string|null}>>`SELECT to_jsonb(m)->>'accountingLocationCostUsd' AS snapshot,to_jsonb(m)->>'accountingGroupId' AS "groupId" FROM stock_movements m WHERE "productId"=${item.id}::uuid AND "referenceType"='STOCK_PLACEMENT'`;
      expect(moves).toHaveLength(2);expect(moves.map(row=>row.snapshot)).toEqual(['25.000000','25.000000']);expect(moves[0].groupId).toBeTruthy();expect(moves[1].groupId).toBe(moves[0].groupId);
      const after=await tx.product.findUniqueOrThrow({where:{id:item.id}});
      expect([after.inventoryValueUsd.toFixed(6),after.averageCostUsd!.toFixed(6),after.valuedQuantity]).toEqual([before.inventoryValueUsd.toFixed(6),before.averageCostUsd!.toFixed(6),before.valuedQuantity]);
    });
  });
});
