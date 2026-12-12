import { prisma as db } from '../../lib/prisma';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { StockTransfersService } from '../stock-transfers/stock-transfers.service';
import { SupplierPurchasesService } from '../suppliers/purchases/supplier-purchases.service';
import { BranchStockService } from './branch-stock.service';
import { inventoryCostChecks } from '../maintenance/invariants/inventory-cost-invariants';

const enabled = process.env.RUN_AVERAGE_COST_DB_TESTS === '1';
const admin = { userId: randomUUID(), role: 'ADMIN' };
const a = randomUUID(), b = randomUUID();
const scope = (id = a) => ({ mode:'single' as const, branchIds:[id] });
const reason = 'Made-up Phase 2B inventory fixture';
let restoreRate: (() => Promise<unknown>) | undefined;
const product = async (currency: 'USD'|'LBP' = 'USD') => {
  const id = randomUUID();
  await db.product.create({data:{id,sku:id,name:'Phase 2B made-up fridge '+id,model:'COST',trackStock:true,priceCurrency:currency,createdById:admin.userId}});
  return id;
};
const change = (productId: string, quantityChange: number, valuation: any, branchId = a, movementType: any = quantityChange > 0 ? 'PURCHASE_RECEIPT' : 'MANUAL_REMOVE') =>
  runFinancialTransaction(tx => BranchStockService.change(tx,{productId,branchId,quantityChange,valuation,movementType,userId:admin.userId,reason}));
const balance = async (id: string) => {
  const row = await db.product.findUniqueOrThrow({where:{id}});
  return {quantity:row.valuedQuantity,value:row.inventoryValueUsd.toFixed(6),average:row.averageCostUsd?.toFixed(6)??null,basis:row.costBasis,stock:row.stockQuantity};
};

describe.runIf(enabled)('inventory cost inside the real stock transaction', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost','127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase2b','/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    await db.user.create({data:{id:admin.userId,username:admin.userId,fullName:'Made-up cost admin',role:'ADMIN',password:'unused'}});
    await db.branch.createMany({data:[a,b].map(id=>({id,code:id,name:'Cost fixture '+id,createdById:admin.userId}))});
  });
  afterAll(async () => {
    await restoreRate?.();
    await db.branch.updateMany({where:{createdById:admin.userId},data:{isActive:false}});
    await db.$disconnect();
  });

  it('keeps the fridge value and movement costs exact after the later purchase', async () => {
    const id=await product();
    await change(id,10,{kind:'PURCHASE',costUsd:'3000'});
    await change(id,5,{kind:'PURCHASE',costUsd:'1700'});
    expect(await balance(id)).toEqual({quantity:15,value:'4700.000000',average:'313.333333',basis:'ACTUAL',stock:15});
    const sold=await change(id,-3,{kind:'AVERAGE'},a,'SALE_FULFILLMENT');
    expect(sold.movement?.costUsd?.toFixed(6)).toBe('-940.000000');
    expect(sold.movement?.unitCostUsd?.toFixed(6)).toBe('313.333333');
    await change(id,8,{kind:'PURCHASE',costUsd:'2320'});
    expect(await balance(id)).toEqual({quantity:20,value:'6080.000000',average:'304.000000',basis:'ACTUAL',stock:20});
    expect((await db.stockMovement.findUniqueOrThrow({where:{id:sold.movement!.id}})).costUsd?.toFixed(6)).toBe('-940.000000');
    expect((await inventoryCostChecks(db, [id])).every(check => check.status === 'OK')).toBe(true);
  });

  it('writes every rounded share and takes all final value', async () => {
    const id=await product();await change(id,3,{kind:'PURCHASE',costUsd:'1000'});
    const costs=[];
    for(let index=0;index<3;index++)costs.push((await change(id,-1,{kind:'AVERAGE'})).movement?.costUsd?.toFixed(6));
    expect(costs).toEqual(['-333.333333','-333.333334','-333.333333']);
    expect(await balance(id)).toMatchObject({quantity:0,value:'0.000000',average:null,stock:0});
    expect((await inventoryCostChecks(db, [id])).every(check => check.status === 'OK')).toBe(true);
  });

  it('keeps transit valued, writes only shortage loss, and cancels without value changes', async () => {
    const id=await product();await change(id,5,{kind:'PURCHASE',costUsd:'1000'});
    const sent=await StockTransfersService.create({fromBranchId:a,toBranchId:b,items:[{productId:id,quantity:4}],idempotencyKey:randomUUID()},admin,scope());
    const inTransit=await StockTransfersService.send(sent.id,admin,scope());
    expect(await balance(id)).toMatchObject({quantity:5,value:'1000.000000',stock:1});
    const input={items:[{lineId:inTransit.items[0].id,receivedQuantity:3,shortQuantity:1}],shortReason:reason};
    await StockTransfersService.receive(sent.id,input,admin,scope(b));
    await StockTransfersService.receive(sent.id,input,admin,scope(b));
    expect(await balance(id)).toMatchObject({quantity:4,value:'800.000000',stock:4});
    const entries=await db.inventoryCostAdjustment.findMany({where:{productId:id}});
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({kind:'TRANSFER_LOSS',quantityDelta:-1,branchId:a,costBasis:'ACTUAL'});
    expect(entries[0].amountUsd.toFixed(6)).toBe('-200.000000');
    const next=await StockTransfersService.create({fromBranchId:a,toBranchId:b,items:[{productId:id,quantity:1}],idempotencyKey:randomUUID()},admin,scope());
    await StockTransfersService.send(next.id,admin,scope());
    await StockTransfersService.cancel(next.id,{reason},admin,scope());
    expect(await balance(id)).toMatchObject({quantity:4,value:'800.000000',stock:4});
  });

  it('uses saved total costs and refuses a negative value or orphan value atomically', async () => {
    const id=await product();await change(id,2,{kind:'PURCHASE',costUsd:'100'});
    const before=await balance(id), movements=await db.stockMovement.count({where:{productId:id}});
    for(const [quantity,cost] of [[-1,'150'],[-2,'50']] as const){
      await expect(change(id,quantity,{kind:'SAVED',costUsd:cost,costBasis:'ACTUAL'})).rejects.toMatchObject({code:'INVENTORY_COST_INVALID'});
      expect(await balance(id)).toEqual(before);
      expect(await db.stockMovement.count({where:{productId:id}})).toBe(movements);
    }
    await change(id,-1,{kind:'SAVED',costUsd:'75',costBasis:'ACTUAL'});
    expect(await balance(id)).toMatchObject({quantity:1,value:'25.000000',average:'25.000000'});
    await change(id,1,{kind:'SAVED',costUsd:'75',costBasis:'ACTUAL'});
    expect(await balance(id)).toEqual(before);
  });

  it('serializes cost shares when two different branches sell the same product', async () => {
    const id=await product();await change(id,2,{kind:'PURCHASE',costUsd:'1000'});
    await runFinancialTransaction(async tx => {
      await BranchStockService.change(tx,{productId:id,branchId:a,quantityChange:-1,valuation:{kind:'LOCATION'},movementType:'TRANSFER_OUT',userId:admin.userId,reason});
      await BranchStockService.change(tx,{productId:id,branchId:b,quantityChange:1,valuation:{kind:'LOCATION'},movementType:'TRANSFER_IN',userId:admin.userId,reason});
    });
    const sales=await Promise.all([a,b].map(branch=>change(id,-1,{kind:'AVERAGE'},branch,'SALE_FULFILLMENT')));
    expect(sales.map(row=>row.movement?.costUsd?.toFixed(6))).toEqual(['-500.000000','-500.000000']);
    expect(await balance(id)).toMatchObject({quantity:0,value:'0.000000',average:null,stock:0});
  });

  it('converts the real LBP purchase at its own rate and keeps the last purchase price in LBP', async () => {
    const id=await product('LBP'), supplierId=randomUUID();
    const effectiveFrom=new Date(todayInBusinessTimezone()+'T00:00:00Z');
    const key={fromCurrency:'USD' as const,toCurrency:'LBP' as const,effectiveFrom};
    const previous=await db.exchangeRate.findUnique({where:{fromCurrency_toCurrency_effectiveFrom:key}});
    const rate=await db.exchangeRate.upsert({where:{fromCurrency_toCurrency_effectiveFrom:key},create:{...key,rate:'89500',createdById:admin.userId},update:{rate:'89500'}});
    restoreRate=()=>previous?db.exchangeRate.update({where:{id:previous.id},data:{rate:previous.rate}}):db.exchangeRate.delete({where:{id:rate.id}});
    await db.supplier.create({data:{id:supplierId,branchId:a,name:'Made-up LBP cost supplier',phone:supplierId,createdById:admin.userId}});
    const taxId=randomUUID(),profileId=randomUUID();
    await db.taxRate.create({data:{id:taxId,code:taxId,name:'Cost fixture VAT',nameAr:'ضريبة اختبار التكلفة',ratePercent:'11',effectiveFrom:new Date('2020-01-01'),createdById:admin.userId}});
    await db.taxProfile.create({data:{id:profileId,code:profileId,name:'Cost fixture profile',nameAr:'اختبار التكلفة',taxRateId:taxId}});
    const input={idempotencyKey:randomUUID(),transactionDate:todayInBusinessTimezone(),description:reason,currency:'LBP' as const,receiveStock:true,lines:[{kind:'EXISTING_PRODUCT' as const,productId:id,quantity:2,unitPrice:'993450',priceIncludesVat:true,taxProfileId:profileId}]};
    const original=await SupplierPurchasesService.create(supplierId,input,admin,{},scope());
    const replay=await SupplierPurchasesService.create(supplierId,input,admin,{},scope());
    expect(replay.id).toBe(original.id);
    // Phase 4 owner decision: the shop is not VAT-registered, so the paid
    // purchase VAT is part of cost (2 x 993,450 LBP / 89,500 = USD 22.20).
    expect(await balance(id)).toMatchObject({quantity:2,value:'22.200000',average:'11.100000',basis:'ACTUAL'});
    // The last purchase price stays in LBP (now VAT-inclusive); the USD
    // average never replaces that price or its label inputs.
    expect((await db.product.findUniqueOrThrow({where:{id}})).costPrice?.toFixed(2)).toBe('993450.00');
  });

  it('refuses an external link to an earlier receiving instead of posting a late price twice', async () => {
    const id=await product(),supplierId=randomUUID();
    await db.supplier.create({data:{id:supplierId,branchId:a,name:'Made-up strict API supplier',phone:supplierId,createdById:admin.userId}});
    const {app}=await import('../../app.js');
    const response=await request(app).post(`/api/v1/suppliers/${supplierId}/purchases`).set('Authorization','Bearer '+jwt.sign(admin,process.env.JWT_SECRET!)).set('X-Branch-Scope',a).send({transactionDate:todayInBusinessTimezone(),description:reason,receiveStock:false,receivingId:randomUUID(),lines:[{kind:'EXISTING_PRODUCT',productId:id,quantity:1,unitPrice:'100.00'}]});
    expect(response.status).toBe(400);
    expect(response.body.error.message).toContain('receivingId');
    expect(await db.supplierTransaction.count({where:{supplierId}})).toBe(0);
    expect(await balance(id)).toMatchObject({quantity:0,value:'0.000000',stock:0});
  },90000);
});
