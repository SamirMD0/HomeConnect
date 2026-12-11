import {AccountingDecimal as D,accountingError} from './money';
import {decimal as dec,SourceContext,text,type StoredRow} from './source-context';
import {currentGrniExact,invoiceFacts} from './supplier-values';

const inventorySeeds=new WeakMap<SourceContext,Promise<InstanceType<typeof D>>>();
const grniSeeds=new WeakMap<SourceContext,Promise<InstanceType<typeof D>>>();
async function inventoryBefore(ctx:SourceContext){
  if(!inventorySeeds.has(ctx))inventorySeeds.set(ctx,(async()=>{
    const value=(await ctx.tx.product.aggregate({_sum:{inventoryValueUsd:true}}))._sum.inventoryValueUsd??new D(0);
    let before=new D(value.toString());
    for(const id of ctx.ids('products')){
      const old=await ctx.get('products',id,'before'),current=await ctx.get('products',id);
      before=before.minus(dec(current??{},'inventoryValueUsd')).plus(dec(old??{},'inventoryValueUsd'));
    }
    return before;
  })());
  return inventorySeeds.get(ctx)!;
}
async function grniBefore(ctx:SourceContext){
  if(!grniSeeds.has(ctx))grniSeeds.set(ctx,(async()=>{
    let before=await currentGrniExact(ctx);
    for(const id of ctx.ids('stock_movements')){
      for(const phase of ['before','after'] as const){const row=await ctx.get('stock_movements',id,phase);if(row&&['PURCHASE_RECEIPT','PURCHASE_RECEIPT_REVERSAL'].includes(text(row,'movementType')))before=before.plus(dec(row,'costUsd').mul(phase==='before'?1:-1));}
    }
    const invoices=new Set(ctx.ids('supplier_transactions'));
    for(const id of ctx.ids('supplier_purchase_lines'))for(const phase of ['before','after'] as const){const row=await ctx.get('supplier_purchase_lines',id,phase);if(row)invoices.add(text(row,'supplierTransactionId'));}
    for(const id of invoices){const old=await invoiceFacts(ctx,await ctx.get('supplier_transactions',id,'before'),'before'),current=await invoiceFacts(ctx,await ctx.get('supplier_transactions',id),'after');before=before.plus(current.grni.mul(current.sign)).minus(old.grni.mul(old.sign));}
    for(const id of ctx.ids('inventory_cost_adjustments'))for(const phase of ['before','after'] as const){const row=await ctx.get('inventory_cost_adjustments',id,phase);if(row&&text(row,'kind')==='COST_ADJUSTMENT'&&await ctx.get('supplier_transactions',text(row,'referenceId'),phase))before=before.plus(dec(row,'amountUsd').mul(phase==='before'?1:-1));}
    return before;
  })());
  return grniSeeds.get(ctx)!;
}

type PoolRow={exactUsd:{toFixed(places:number):string;toString():string};postedUsd:{toFixed(places:number):string;toString():string}};
/** Pools allocate cents from exact saved six-decimal amounts, also while OFF. */
export async function advanceValuationPool(ctx:SourceContext,key:string,delta:InstanceType<typeof D>){
  await ctx.beforeValuationWrite();
  if(!ctx.valuationCache.has('lock')){await ctx.tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('accounting:valuation-pools',0))::text`;ctx.valuationCache.set('lock',true);}
  let pool=ctx.valuationCache.get(`pool:${key}`) as PoolRow|undefined??await ctx.tx.accountingValuationPool.findUnique({where:{id:key}});
  if(!pool){const initial=key==='INVENTORY'?await inventoryBefore(ctx):key==='GOODS_RECEIVED_UNBILLED'?await grniBefore(ctx):new D(0);pool=await ctx.tx.accountingValuationPool.create({data:{id:key,exactUsd:initial.toFixed(6),postedUsd:initial.toFixed(2)}});}
  const exact=new D(pool.exactUsd.toString()).plus(delta).toDecimalPlaces(6),posted=exact.toDecimalPlaces(2);
  if(key==='INVENTORY'&&exact.lt(0))throw accountingError('Captured inventory would have a negative value','ستصبح قيمة المخزون الملتقطة سالبة');
  // Written once when the flush ends (writeValuationPools); a rolled-back group restores the cache.
  ctx.valuationCache.set(`pool:${key}`,{exactUsd:new D(exact.toFixed(6)),postedUsd:new D(posted.toFixed(2)),dirty:true});
  ctx.recordValuation(`pool:${key}`,{before:{exactUsd:pool.exactUsd.toFixed(6),postedUsd:pool.postedUsd.toFixed(2)},after:{exactUsd:exact.toFixed(6),postedUsd:posted.toFixed(2)},deltaExactUsd:delta.toFixed(6),deltaUsd:posted.minus(pool.postedUsd.toString()).toFixed(2)});
  return posted.minus(pool.postedUsd.toString());
}
export async function inventoryCents(ctx:SourceContext,productId:string,delta:InstanceType<typeof D>){
  const global=await advanceValuationPool(ctx,'INVENTORY',delta);
  let position=await ctx.tx.accountingInventoryPosition.findUnique({where:{productId}});
  if(!position){const before=(await ctx.get('products',productId,'before'))??{} as StoredRow;const exact=dec(before,'inventoryValueUsd');position=await ctx.tx.accountingInventoryPosition.create({data:{productId,exactUsd:exact.toFixed(6),postedUsd:exact.toFixed(2)}});}
  const exact=new D(position.exactUsd.toString()).plus(delta).toDecimalPlaces(6),posted=exact.toDecimalPlaces(2),product=posted.minus(position.postedUsd.toString());
  if(exact.lt(0))throw accountingError('Product accounting value would be negative','ستصبح القيمة المحاسبية للمنتج سالبة');
  await ctx.tx.accountingInventoryPosition.update({where:{productId},data:{exactUsd:exact.toFixed(6),postedUsd:posted.toFixed(2)}});
  ctx.recordValuation(`product:${productId}`,{before:{exactUsd:position.exactUsd.toFixed(6),postedUsd:position.postedUsd.toFixed(2)},after:{exactUsd:exact.toFixed(6),postedUsd:posted.toFixed(2)},deltaExactUsd:delta.toFixed(6),deltaUsd:product.toFixed(2),allocationUsd:global.minus(product).toFixed(2)});
  return {product,allocation:global.minus(product)};
}

/** Persists the pool totals a capture flush advanced; called once after every source group is settled. */
export async function writeValuationPools(ctx:SourceContext){
  for(const [cacheKey,value] of ctx.valuationCache){
    if(!cacheKey.startsWith('pool:')||!(value as {dirty?:boolean}).dirty)continue;
    const pool=value as PoolRow;
    await ctx.tx.accountingValuationPool.update({where:{id:cacheKey.slice(5)},data:{exactUsd:pool.exactUsd.toFixed(6),postedUsd:pool.postedUsd.toFixed(2)}});
  }
}
