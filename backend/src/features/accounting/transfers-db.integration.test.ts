import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {accountingDbEnabled,withAccountingFixture} from '../../test/accounting-fixture';
import {captureAccountingTransaction} from './capture-transaction';
import {BranchStockService,type BranchStockChange} from '../inventory/branch-stock.service';

async function net(tx:Prisma.TransactionClient,code:string,location?:string){return (await tx.journalLine.findMany({where:{account:{code},...(location?{location}:{})}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
async function productNet(tx:Prisma.TransactionClient,productId:string){return (await tx.journalLine.findMany({where:{account:{code:'370001'},productId}})).reduce((sum,row)=>sum.plus(row.amountUsd.mul(row.side==='DEBIT'?1:-1)),new Prisma.Decimal(0)).toFixed(2);}
const shopValue=async(tx:Prisma.TransactionClient)=>((await tx.product.aggregate({_sum:{inventoryValueUsd:true}}))._sum.inventoryValueUsd??new Prisma.Decimal(0)).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
async function change(tx:Prisma.TransactionClient,input:BranchStockChange){const result=await BranchStockService.change(tx,input);if(result.movement)await tx.stockMovement.update({where:{id:result.movement.id},data:{createdAt:new Date()}});return result;}
describe.runIf(accountingDbEnabled)('historical transfer carrying values',()=>{
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));});
  afterEach(()=>vi.useRealTimers());
  it.each(['RECEIVE_SHORT','CANCEL'] as const)('keeps send-time value through %s after a later purchase changes average cost',async action=>{
    await withAccountingFixture(async(tx,f)=>{
      const destination=await tx.branch.create({data:{code:randomUUID(),name:randomUUID(),createdById:f.actorId}});
      const valueBefore=await shopValue(tx);
      const product=await tx.product.create({data:{sku:randomUUID(),name:'Transfer product',model:'SYNTHETIC',trackStock:true,createdById:f.actorId}});
      await change(tx,{productId:product.id,branchId:f.branchId,userId:f.actorId,quantityChange:5,movementType:'PURCHASE_RECEIPT',valuation:{kind:'PURCHASE',costUsd:'1000'},reason:'Initial stock'});await captureAccountingTransaction(tx);
      const transfer=await tx.stockTransfer.create({data:{number:randomUUID(),idempotencyKey:randomUUID(),requestFingerprint:randomUUID(),fromBranchId:f.branchId,toBranchId:destination.id,createdById:f.actorId}});
      const item=await tx.stockTransferLine.create({data:{transferId:transfer.id,productId:product.id,quantity:4}});
      const out=await change(tx,{productId:product.id,branchId:f.branchId,userId:f.actorId,quantityChange:-4,movementType:'TRANSFER_OUT',valuation:{kind:'LOCATION'},reason:'Send transfer',referenceType:'STOCK_TRANSFER_LINE',referenceId:item.id});
      await tx.stockTransferLine.update({where:{id:item.id},data:{outMovementId:out.movement!.id}});
      await tx.stockTransfer.update({where:{id:transfer.id},data:{status:'SENT',sentAt:new Date(),sentById:f.actorId}});await captureAccountingTransaction(tx);
      expect(await net(tx,'370001','IN_TRANSIT')).toBe('800.00');expect(await net(tx,'688000')).toBe('0.00');
      await change(tx,{productId:product.id,branchId:f.branchId,userId:f.actorId,quantityChange:2,movementType:'PURCHASE_RECEIPT',valuation:{kind:'PURCHASE',costUsd:'800'},reason:'Later higher-cost purchase'});await captureAccountingTransaction(tx);
      if(action==='CANCEL'){
        const undo=await change(tx,{productId:product.id,originalMovementId:out.movement!.id,userId:f.actorId,quantityChange:4,movementType:'TRANSFER_CANCEL',valuation:{kind:'LOCATION'},reason:'Cancel sent transfer',referenceType:'STOCK_TRANSFER_LINE',referenceId:item.id});
        await tx.stockTransferLine.update({where:{id:item.id},data:{cancelMovementId:undo.movement!.id}});
        await tx.stockTransfer.update({where:{id:transfer.id},data:{status:'CANCELLED',cancelledAt:new Date(),cancelledById:f.actorId,cancelReason:'Cancel transfer'}});
      }else{
        const received=await change(tx,{productId:product.id,branchId:destination.id,userId:f.actorId,quantityChange:3,movementType:'TRANSFER_IN',valuation:{kind:'LOCATION'},reason:'Receive transfer',referenceType:'STOCK_TRANSFER_LINE',referenceId:item.id});
        await change(tx,{productId:product.id,branchId:f.branchId,originalMovementId:out.movement!.id,userId:f.actorId,quantityChange:0,movementType:'TRANSFER_OUT',valuation:{kind:'TRANSFER_LOSS',quantity:1},reason:'One unit short',referenceType:'STOCK_TRANSFER_LINE',referenceId:item.id});
        const adjustment=await tx.inventoryCostAdjustment.findFirstOrThrow({where:{referenceId:item.id}});await tx.inventoryCostAdjustment.update({where:{id:adjustment.id},data:{createdAt:new Date()}});
        await tx.stockTransferLine.update({where:{id:item.id},data:{receivedQuantity:3,shortQuantity:1,inMovementId:received.movement!.id}});
        await tx.stockTransfer.update({where:{id:transfer.id},data:{status:'RECEIVED',receivedAt:new Date(),receivedById:f.actorId}});
      }
      await captureAccountingTransaction(tx);
      expect(await net(tx,'370001','IN_TRANSIT')).toBe('0.00');
      expect(await productNet(tx,product.id)).toBe(action==='CANCEL'?'1800.00':'1542.86');
      // R14: the whole 370001 control equals the rounded six-decimal shop value.
      expect(await net(tx,'370001')).toBe((await shopValue(tx)).minus(valueBefore).toFixed(2));expect(await net(tx,'688000')).toBe(action==='CANCEL'?'0.00':'257.14');
      expect((await tx.stockMovement.findUniqueOrThrow({where:{id:out.movement!.id}})).accountingLocationCostUsd!.toFixed(6)).toBe('800.000000');
      const inventory=await tx.product.findUniqueOrThrow({where:{id:product.id}});expect(inventory.inventoryValueUsd.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP).toFixed(2)).toBe(await productNet(tx,product.id));
    },true);
  });
});
