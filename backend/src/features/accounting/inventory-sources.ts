import {AccountingDecimal as D,accountingError} from './money';
import {accountingLine as line,decimal as dec,SourceContext,text,type Phase,type StoredRow} from './source-context';
import {advanceValuationPool,inventoryCents} from './valuation-pools';
import type {JournalLineInput} from './types';

function valueLine(key:string,value:InstanceType<typeof D>,natural:'DEBIT'|'CREDIT',branch:string,description:string,dimensions:Partial<JournalLineInput>={}){
  return line(key,value.gte(0)?natural:natural==='DEBIT'?'CREDIT':'DEBIT',value.abs(),value.abs(),'USD','1',branch,description,dimensions);
}
async function home(ctx:SourceContext){const settings=await ctx.tx.accountingSettings.findUniqueOrThrow({where:{id:1}});if(!settings.homeBranchId)throw accountingError('Choose the home branch for unassigned stock','اختر الفرع الرئيسي للمخزون غير الموزع');return settings.homeBranchId;}
async function counter(ctx:SourceContext,row:StoredRow,phase:Phase){
  const type=text(row,'movementType');
  if(['PURCHASE_RECEIPT','PURCHASE_RECEIPT_REVERSAL'].includes(type)){
    const item=(await ctx.list('supplier_receiving_items','stockMovementId',text(row,'id'),phase))[0]??(await ctx.list('supplier_receiving_items','reversalStockMovementId',text(row,'id'),phase))[0];
    const receiving=item?await ctx.get('supplier_receivings',text(item,'receivingId'),phase):null;
    return {key:'GOODS_RECEIVED_UNBILLED',natural:'CREDIT' as const,dimensions:{supplierId:receiving?text(receiving,'supplierId')||null:null}};
  }
  if(['SALE_FULFILLMENT','SALE_CANCEL_RESTORE','SALE_RETURN_SELLABLE','SALE_RETURN_REVERSAL','SERVICE_PART_USED'].includes(type)){
    let key='COGS';
    if(text(row,'referenceType')==='DAMAGED_RETURN_RECOVERY')key='STOCK_LOSS';
    return {key,natural:'DEBIT' as const,dimensions:{}};
  }
  const gain=dec(row,'costUsd').gte(0);
  return {key:gain?'STOCK_GAIN':'STOCK_LOSS',natural:gain?'CREDIT' as const:'DEBIT' as const,dimensions:{}};
}

export async function stockMovementPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const prior=await ctx.priorPosition('STOCK_MOVEMENT',text(row,'id'));
  const original=await ctx.get('stock_movements',text(row,'id'),'before');
  if(original&&text(original,'costUsd')!==text(row,'costUsd'))throw accountingError('Saved stock costs cannot be edited; record a stock correction','لا يمكن تعديل كلفة مخزون محفوظة؛ سجّل تصحيح مخزون');
  if(prior)return prior;
  if(row.costUsd==null)throw accountingError('The saved stock value is missing','قيمة المخزون المحفوظة مفقودة');
  const exact=dec(row,'costUsd');
  if(exact.eq(0))return [];
  const productId=text(row,'productId'),branch=text(row,'branchId')||await home(ctx),location=text(row,'branchId')?'SHELF' as const:'UNASSIGNED' as const,offset=await counter(ctx,row,phase);
  if(phase==='before'){
    const cents=exact.toDecimalPlaces(2),offsetValue=offset.natural==='DEBIT'?cents.negated():cents;
    return [...valueLine('INVENTORY',cents,'DEBIT',branch,'Saved stock cost / كلفة مخزون محفوظة',{productId,location,exactInventoryUsd:exact.toFixed(6)}),...valueLine(offset.key,offsetValue,offset.natural,branch,'Saved stock counterpart / مقابل مخزون محفوظ',offset.dimensions)];
  }
  const before=await ctx.get('stock_movements',text(row,'id'),'before');
  if(before){
    if(!dec(before,'costUsd').eq(exact))throw accountingError('Saved stock costs cannot be edited; record a stock correction','لا يمكن تعديل كلفة مخزون محفوظة؛ سجّل تصحيح مخزون');
    return stockMovementPosition(ctx,before,'before');
  }
  const cents=await inventoryCents(ctx,productId,exact);
  let counterExact=exact;
  if(offset.natural==='DEBIT')counterExact=exact.negated();
  const counterCents=await advanceValuationPool(ctx,offset.key,counterExact);
  const counterNatural=offset.natural;
  return [...valueLine('INVENTORY',cents.product,'DEBIT',branch,'Saved product cost / كلفة منتج محفوظة',{productId,location,exactInventoryUsd:exact.toFixed(6)}),
    ...valueLine('INVENTORY',cents.allocation,'DEBIT',branch,'Inventory cent allocation / تخصيص سنتات المخزون',{location,exactInventoryUsd:'0.000000'}),
    ...valueLine(offset.key,counterCents,counterNatural,branch,'Stock value movement / حركة قيمة المخزون',offset.dimensions)];
}

export async function placementPosition(ctx:SourceContext,groupId:string,phase:Phase):Promise<JournalLineInput[]>{
  const moves=await ctx.list('stock_movements','accountingGroupId',groupId,phase);
  if(!moves.length)return [];
  const out=moves.find(row=>!text(row,'branchId')&&dec(row,'quantityChange').lt(0)),into=moves.find(row=>text(row,'branchId')&&dec(row,'quantityChange').gt(0));
  if(!out||!into||out.accountingLocationCostUsd==null)throw accountingError('The saved placement value is incomplete','قيمة توزيع المخزون المحفوظة غير مكتملة');
  const cost=dec(out,'accountingLocationCostUsd').toDecimalPlaces(2),productId=text(out,'productId');
  return [...valueLine('INVENTORY',cost,'DEBIT',text(into,'branchId'),'Placed stock / مخزون موزع',{productId,location:'SHELF',exactInventoryUsd:dec(out,'accountingLocationCostUsd').toFixed(6)}),...valueLine('INVENTORY',cost,'CREDIT',await home(ctx),'Unassigned stock placed / توزيع مخزون غير معيّن',{productId,location:'UNASSIGNED',exactInventoryUsd:dec(out,'accountingLocationCostUsd').toFixed(6)})];
}

export async function transferPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||['DRAFT','CANCELLED'].includes(text(row,'status')))return [];
  const result:JournalLineInput[]=[],id=text(row,'id'),source=text(row,'fromBranchId');
  for(const item of await ctx.list('stock_transfer_lines','transferId',id,phase)){
    const movement=text(item,'outMovementId')?await ctx.get('stock_movements',text(item,'outMovementId'),phase):null;
    if(!movement||movement.accountingLocationCostUsd==null)throw accountingError('The send-time transfer value needs review','تحتاج قيمة التحويل وقت الإرسال إلى مراجعة');
    const exact=dec(movement,'accountingLocationCostUsd'),cost=exact.toDecimalPlaces(2),dims={productId:text(item,'productId'),transferId:id};
    result.push(...valueLine('INVENTORY',cost,'CREDIT',source,'Stock sent / مخزون مرسل',{...dims,location:'SHELF',exactInventoryUsd:exact.toFixed(6)}));
    if(text(row,'status')==='SENT')result.push(...valueLine('INVENTORY',cost,'DEBIT',source,'Stock in transit / مخزون قيد النقل',{...dims,location:'IN_TRANSIT',exactInventoryUsd:exact.toFixed(6)}));
    else{
      const received=exact.mul(dec(item,'receivedQuantity')).div(dec(item,'quantity')).toDecimalPlaces(6),receivedCents=received.toDecimalPlaces(2),short=exact.minus(received);
      result.push(...valueLine('INVENTORY',receivedCents,'DEBIT',text(row,'toBranchId'),'Transferred stock received / استلام مخزون محوّل',{...dims,location:'SHELF',exactInventoryUsd:received.toFixed(6)}));
      // Restore the sent carrying share to the source before the separately
      // saved TRANSFER_LOSS adjustment removes its actual average-cost loss.
      result.push(...valueLine('INVENTORY',cost.minus(receivedCents),'DEBIT',source,'Short transfer carrying share / القيمة الدفترية لنقص التحويل',{...dims,location:'SHELF',exactInventoryUsd:short.toFixed(6)}));
    }
  }
  return result;
}

export async function costAdjustmentPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const old=await ctx.priorPosition('INVENTORY_ADJUSTMENT',text(row,'id'));if(old)return old;
  const exact=dec(row,'amountUsd'),branch=text(row,'branchId'),productId=text(row,'productId');
  if(exact.eq(0))return [];
  const invoice=text(row,'kind')==='COST_ADJUSTMENT'?await ctx.get('supplier_transactions',text(row,'referenceId'),phase):null;
  const key=invoice?'GOODS_RECEIVED_UNBILLED':exact.gt(0)?'STOCK_GAIN':'STOCK_LOSS';
  const cents=phase==='after'?await inventoryCents(ctx,productId,exact):{product:exact.toDecimalPlaces(2),allocation:new D(0)};
  const counterDelta=key==='STOCK_LOSS'?exact.abs():exact;
  const counterValue=phase==='after'?await advanceValuationPool(ctx,key,counterDelta):counterDelta.toDecimalPlaces(2);
  return [...valueLine('INVENTORY',cents.product,'DEBIT',branch,'Saved inventory adjustment / تعديل قيمة مخزون محفوظ',{productId,location:'SHELF',exactInventoryUsd:exact.toFixed(6)}),...valueLine('INVENTORY',cents.allocation,'DEBIT',branch,'Inventory cent allocation / تخصيص سنتات المخزون',{location:'SHELF',exactInventoryUsd:'0.000000'}),...valueLine(key,counterValue,key==='STOCK_LOSS'?'DEBIT':'CREDIT',branch,text(row,'reason','Inventory adjustment / تعديل مخزون'))];
}

export async function productValuePosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const id=text(row,'id'),prior=await ctx.priorPosition('PRODUCT_VALUE',id);
  if(phase==='before')return prior??[];
  const before=await ctx.get('products',id,'before');
  let sourced=new D(0);
  for(const table of ['stock_movements','inventory_cost_adjustments'] as const)for(const sourceId of ctx.changedIdsWhere(table,'productId',id))for(const side of ['before','after'] as const){
    const source=await ctx.get(table,sourceId,side);
    if(source&&text(source,'productId')===id)sourced=sourced.plus(dec(source,table==='stock_movements'?'costUsd':'amountUsd').mul(side==='after'?1:-1));
  }
  const residual=dec(row,'inventoryValueUsd').minus(dec(before??{},'inventoryValueUsd')).minus(sourced);
  if(residual.eq(0))return prior??[];
  if(before)throw accountingError('Inventory value changed without a saved stock cost source','تغيرت قيمة المخزون دون مصدر كلفة مخزون محفوظ');
  const branch=await home(ctx),cents=await inventoryCents(ctx,id,residual),gain=await advanceValuationPool(ctx,'STOCK_GAIN',residual);
  return [...valueLine('INVENTORY',cents.product,'DEBIT',branch,'Initial unassigned stock value / قيمة مخزون أولي غير موزع',{productId:id,location:'UNASSIGNED',exactInventoryUsd:residual.toFixed(6)}),...valueLine('INVENTORY',cents.allocation,'DEBIT',branch,'Inventory cent allocation / تخصيص سنتات المخزون',{location:'UNASSIGNED',exactInventoryUsd:'0.000000'}),...valueLine('STOCK_GAIN',gain,'CREDIT',branch,'Initial stock value / قيمة مخزون أولي')];
}

export async function returnCostPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const prior=await ctx.priorPosition('RETURN_COST',text(row,'id'));if(prior)return prior;
  const before=await ctx.get('sales_return_items',text(row,'id'),'before');
  const exact=row.recoveredAt&&before?dec(before,'damagedLossUsd'):dec(row,'damagedLossUsd');
  if(exact.eq(0))return [];
  const parent=await ctx.get('sales_returns',text(row,'salesReturnId'),phase);if(!parent)throw accountingError('The return cost source is incomplete','مصدر كلفة المرتجع غير مكتمل');
  const branch=text(parent,'branchId'),dims={productId:text(row,'productId')||null};
  const loss=phase==='after'?await advanceValuationPool(ctx,'STOCK_LOSS',exact):exact.toDecimalPlaces(2),cogs=phase==='after'?await advanceValuationPool(ctx,'COGS',exact.negated()):exact.toDecimalPlaces(2).negated();
  return [...valueLine('STOCK_LOSS',loss,'DEBIT',branch,'Damaged returned goods / بضائع مرتجعة تالفة',dims),...valueLine('COGS',cogs,'DEBIT',branch,'Returned goods cost / كلفة بضائع مرتجعة',dims)];
}
