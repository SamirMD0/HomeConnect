import type { AccountingSourceChange, Prisma } from '@prisma/client';
import {prismaDateToBusinessDate,todayInBusinessTimezone} from '../financial/domain/business-date';
import { AccountingService } from './accounting.service';
import { accountingError, AccountingDecimal as D } from './money';
import { SourceContext, savedDay, text, type SourceTable, type StoredRow } from './source-context';
import { chequeHoldingPosition, exchangePosition, expensePosition, shortageWriteOffPosition, voucherPosition } from './treasury-sources';
import type { CaptureInput, JournalLineInput, StoredAccountingSnapshot } from './types';
import {lockAccountingSettings} from './periods';
import {writeValuationPools} from './valuation-pools';
import {logger} from '../../lib/logger';
import {isSerializationConflict} from '../financial/infrastructure/serialization';
import {advanceApplicationPosition,independentObligationPosition,salePosition,prepaidPosition,importPaymentPosition,returnPosition,creditApplicationPosition} from './customer-sources';
import {supplierPosition} from './supplier-sources';
import {stockMovementPosition,placementPosition,transferPosition,costAdjustmentPosition,productValuePosition,returnCostPosition} from './inventory-sources';

type Owner={table:SourceTable;id:string;type:string};
async function ownerRow(ctx:SourceContext,target:Owner,phase:'before'|'after'){
  if(target.type==='STOCK_PLACEMENT')return (await ctx.list('stock_movements','accountingGroupId',target.id,phase)).find(row=>!text(row,'branchId'))??null;
  return ctx.get(target.table,target.id,phase);
}
async function returnOwner(ctx:SourceContext,id:string):Promise<Owner>{
  const row=await ctx.get('sales_returns',id)??await ctx.get('sales_returns',id,'before');
  return {table:'sales_returns',id:row&&text(row,'reversesReturnId')?text(row,'reversesReturnId'):id,type:'SALE_RETURN'};
}
async function paymentOwner(ctx:SourceContext,id:string):Promise<Owner>{
  const payment=await ctx.get('payments',id)??await ctx.get('payments',id,'before');
  const vouchers=await ctx.list('treasury_vouchers','sourceId',id);
  const receipt=vouchers.filter(row=>text(row,'type')==='RECEIPT').sort((a,b)=>Number(text(b,'sourceRevision'))-Number(text(a,'sourceRevision')))[0];
  if(receipt)return {table:'treasury_vouchers',id:text(receipt,'id'),type:'TREASURY_VOUCHER'};
  return {table:'payments',id,type:payment&&text(payment,'treasuryExcludedReason')==='CUSTOMER_IMPORT'?'IMPORT_PAYMENT':'MISSING_PAYMENT'};
}
async function voucherOwner(ctx:SourceContext,id:string):Promise<Owner>{
  const row=await ctx.get('treasury_vouchers',id)??await ctx.get('treasury_vouchers',id,'before');
  if(row&&['EXPENSE','CURRENCY_EXCHANGE'].includes(text(row,'sourceType')))return {table:text(row,'sourceType')==='EXPENSE'?'expenses':'currency_exchanges',id:text(row,'sourceId'),type:text(row,'sourceType')};
  if(row&&text(row,'sourceType')==='CUSTOMER_REFUND'){
    const refund=await ctx.get('cash_refunds',text(row,'sourceId'))??await ctx.get('cash_refunds',text(row,'sourceId'),'before');
    if(refund)return returnOwner(ctx,text(refund,'salesReturnId'));
  }
  if(row&&text(row,'sourceType')==='RETURN_REVERSAL')return returnOwner(ctx,text(row,'sourceId'));
  return {table:'treasury_vouchers',id,type:'TREASURY_VOUCHER'};
}
async function owner(ctx:SourceContext,change:AccountingSourceChange):Promise<Owner>{
  const table=change.sourceType as SourceTable,row=(change.after??change.before) as StoredRow,id=change.sourceId;
  if(table==='treasury_vouchers')return voucherOwner(ctx,id);
  if(table==='treasury_entries')return voucherOwner(ctx,text(row,'voucherId'));
  if(table==='expenses')return {table,id,type:'EXPENSE'};
  if(table==='currency_exchanges')return {table,id,type:'CURRENCY_EXCHANGE'};
  if(table==='cheque_status_changes')return {table:'cheques',id:text(row,'chequeId'),type:'CHEQUE_HOLDING'};
  if(table==='cheques')return {table,id,type:'CHEQUE_HOLDING'};
  if(table==='staff_shortage_write_offs')return {table,id,type:'SHORTAGE_WRITE_OFF'};
  if(table==='products')return {table,id,type:'PRODUCT_VALUE'};
  if(table==='inventory_cost_adjustments')return {table,id,type:'INVENTORY_ADJUSTMENT'};
  if(table==='sales_return_items')return {table,id,type:'RETURN_COST'};
  if(table==='stock_transfers')return {table,id,type:'STOCK_TRANSFER'};
  if(table==='stock_transfer_lines')return {table:'stock_transfers',id:text(row,'transferId'),type:'STOCK_TRANSFER'};
  if(table==='stock_movements'){
    if(text(row,'accountingGroupId'))return {table,id:text(row,'accountingGroupId'),type:'STOCK_PLACEMENT'};
    if(text(row,'referenceType')==='STOCK_TRANSFER_LINE'){
      const item=await ctx.get('stock_transfer_lines',text(row,'referenceId'))??await ctx.get('stock_transfer_lines',text(row,'referenceId'),'before');
      if(item)return {table:'stock_transfers',id:text(item,'transferId'),type:'STOCK_TRANSFER'};
    }
    return {table,id,type:'STOCK_MOVEMENT'};
  }
  if(table==='supplier_purchase_lines')return {table:'supplier_transactions',id:text(row,'supplierTransactionId'),type:'SUPPLIER_TRANSACTION'};
  if(table==='supplier_transactions'){
    if(text(row,'type')==='SUPPLIER_PAYMENT'){
      const voucher=(await ctx.list('treasury_vouchers','sourceId',id)).find(item=>text(item,'type')==='PAYMENT'&&text(item,'sourceRevision')===text(row,'treasuryRevision'));
      if(voucher)return voucherOwner(ctx,text(voucher,'id'));
    }
    return {table,id,type:'SUPPLIER_TRANSACTION'};
  }
  if(table==='payments')return paymentOwner(ctx,id);
  if(table==='payment_allocations')return paymentOwner(ctx,text(row,'paymentId'));
  if(table==='sales_orders')return {table,id,type:'SALE'};
  if(table==='sales_order_items')return {table:'sales_orders',id:text(row,'salesOrderId'),type:'SALE'};
  if(table==='debts')return {table,id,type:'DEBT'};
  if(table==='installment_plans')return {table,id,type:'PLAN'};
  if(table==='customer_advance_applications')return {table,id,type:'ADVANCE_APPLICATION'};
  if(table==='prepaid_purchases')return {table,id,type:'PREPAID'};
  if(table==='sales_returns')return returnOwner(ctx,id);
  if(table==='sales_return_receivable_allocations'||table==='customer_credits')return returnOwner(ctx,text(row,'salesReturnId'));
  if(table==='customer_credit_applications')return {table,id,type:'CREDIT_APPLICATION'};
  if(table==='staff_shortages'&&text(row,'source')==='UNRECOVERED_REFUND')return returnOwner(ctx,text(row,'sourceId'));
  if(table==='customer_advance_refunds'){
    const voucher=(await ctx.list('treasury_vouchers','sourceId',id)).find(item=>text(item,'sourceType')==='CUSTOMER_ADVANCE_REFUND');
    if(voucher)return voucherOwner(ctx,text(voucher,'id'));
  }
  return {table,id,type:table.toUpperCase()};
}

async function position(ctx:SourceContext,target:Owner,phase:'before'|'after'):Promise<JournalLineInput[]>{
  const prior=await ctx.priorPosition(target.type,target.id);
  if(prior&&phase==='before')return prior;
  if(prior&&phase==='after'&&target.type==='TREASURY_VOUCHER'&&!ctx.changesFor(target.table,target.id).length){
    const voucher=await ctx.get('treasury_vouchers',target.id);
    const payment=voucher&&text(voucher,'sourceType')==='CUSTOMER_PAYMENT'?await ctx.get('payments',text(voucher,'sourceId')):null;
    return payment?prior.map(item=>partyControlKeys.has(item.accountKey??'')?{...item,branchId:text(payment,'branchId'),customerId:text(payment,'customerId')||null}:item):prior;
  }
  const row=await ownerRow(ctx,target,phase);
  switch(target.type){
    case 'EXPENSE':return expensePosition(ctx,row,phase);
    case 'CURRENCY_EXCHANGE':return exchangePosition(ctx,row,phase);
    case 'TREASURY_VOUCHER':return voucherPosition(ctx,row,phase);
    case 'CHEQUE_HOLDING':return chequeHoldingPosition(ctx,row,phase);
    case 'SHORTAGE_WRITE_OFF':return shortageWriteOffPosition(ctx,row,phase);
    case 'SALE':return salePosition(ctx,row,phase);
    case 'DEBT':return independentObligationPosition(ctx,'debts',row,phase);
    case 'PLAN':return independentObligationPosition(ctx,'installment_plans',row,phase);
    case 'ADVANCE_APPLICATION':return advanceApplicationPosition(ctx,row,phase);
    case 'PREPAID':return prepaidPosition(ctx,row,phase);
    case 'IMPORT_PAYMENT':return importPaymentPosition(ctx,row,phase);
    case 'SALE_RETURN':return returnPosition(ctx,row,phase);
    case 'CREDIT_APPLICATION':return creditApplicationPosition(ctx,row,phase);
    case 'SUPPLIER_TRANSACTION':return supplierPosition(ctx,row,phase);
    case 'STOCK_MOVEMENT':return stockMovementPosition(ctx,row,phase);
    case 'STOCK_PLACEMENT':return placementPosition(ctx,target.id,phase);
    case 'STOCK_TRANSFER':return transferPosition(ctx,row,phase);
    case 'INVENTORY_ADJUSTMENT':return costAdjustmentPosition(ctx,row,phase);
    case 'PRODUCT_VALUE':return productValuePosition(ctx,row,phase);
    case 'RETURN_COST':return returnCostPosition(ctx,row,phase);
    default:return [];
  }
}
const passiveTables=new Set(['cash_boxes','treasury_daily_closes','staff_shortages','cheque_status_changes','customers','installments','sales_order_items','sales_return_items','sales_return_receivable_allocations','supplier_purchase_lines','supplier_receiving_items','stock_transfer_lines','customer_advances']);
passiveTables.add('supplier_receivings');
passiveTables.add('sales_order_stock_fulfillments');
const supportedTypes=new Set(['EXPENSE','CURRENCY_EXCHANGE','TREASURY_VOUCHER','CHEQUE_HOLDING','SHORTAGE_WRITE_OFF','SALE','DEBT','PLAN','ADVANCE_APPLICATION','PREPAID','IMPORT_PAYMENT','SALE_RETURN','CREDIT_APPLICATION']);
for(const type of ['SUPPLIER_TRANSACTION','STOCK_MOVEMENT','STOCK_PLACEMENT','STOCK_TRANSFER','INVENTORY_ADJUSTMENT','PRODUCT_VALUE','RETURN_COST'])supportedTypes.add(type);
const valuationTypes=new Set(['SUPPLIER_TRANSACTION','STOCK_MOVEMENT','INVENTORY_ADJUSTMENT','PRODUCT_VALUE','RETURN_COST']);
const partyControlKeys=new Set(['CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCES','STORE_CREDIT_LIABILITY']);
function preserveHistoricalDimensions(lines:JournalLineInput[],prior:JournalLineInput[]|null):JournalLineInput[]{
  if(!prior)return lines;
  return lines.map(item=>{
    if(partyControlKeys.has(item.accountKey??'')||!item.cashBoxId&&!['SALES_REVENUE','SERVICE_REVENUE','OWNER_CAPITAL','OWNER_CURRENT'].includes(item.accountKey??''))return item;
    const old=prior.find(saved=>saved.accountKey===item.accountKey&&saved.cashBoxId===item.cashBoxId&&saved.productId===item.productId&&saved.side===item.side);
    return old?{...item,branchId:old.branchId,customerId:old.customerId,supplierId:old.supplierId}:item;
  });
}

async function dependentOwners(ctx:SourceContext,change:AccountingSourceChange):Promise<Owner[]>{
  const rows=[change.before,change.after].filter(Boolean) as StoredRow[];
  const debtIds=new Set<string>();
  if(change.sourceType==='debts')debtIds.add(change.sourceId);
  if(change.sourceType==='payment_allocations')for(const row of rows)if(text(row,'debtId'))debtIds.add(text(row,'debtId'));
  const targets=new Map<string,Owner>();
  // A saved purchase cost adjustment is part of its invoice's matched goods
  // value, so the invoice position must be recomputed in the same capture.
  if(change.sourceType==='inventory_cost_adjustments')for(const row of rows){
    if(text(row,'kind')!=='COST_ADJUSTMENT'||!text(row,'referenceId'))continue;
    const invoice=await ctx.get('supplier_transactions',text(row,'referenceId'))??await ctx.get('supplier_transactions',text(row,'referenceId'),'before');
    if(invoice)targets.set(`invoice:${text(invoice,'id')}`,{table:'supplier_transactions',id:text(invoice,'id'),type:'SUPPLIER_TRANSACTION'});
  }
  for(const id of debtIds)for(const phase of ['before','after'] as const)for(const column of ['debtId','remainderDebtId']){
    for(const prepaid of await ctx.list('prepaid_purchases',column,id,phase))targets.set(text(prepaid,'id'),{table:'prepaid_purchases',id:text(prepaid,'id'),type:'PREPAID'});
  }
  return [...targets.values()];
}

function eventBusinessDate(ctx:SourceContext,target:Owner,group:AccountingSourceChange[],after:StoredRow|null,before:StoredRow|null):string{
  let date=todayInBusinessTimezone();
  const initial=(target.type==='STOCK_PLACEMENT'?group:ctx.changesFor(target.table,target.id)).some(change=>change.operation==='INSERT');
  if(initial&&after){
    const key=target.type==='SALE'?'orderDate':['DEBT','PLAN'].includes(target.type)?'recognitionDate':target.type==='IMPORT_PAYMENT'?'paymentDate':target.type==='SALE_RETURN'?'returnDate':target.type==='CREDIT_APPLICATION'?'appliedAt':target.type==='SUPPLIER_TRANSACTION'?'transactionDate':['STOCK_MOVEMENT','STOCK_PLACEMENT','INVENTORY_ADJUSTMENT','RETURN_COST','PRODUCT_VALUE'].includes(target.type)?'createdAt':'businessDate';
    date=savedDay(after,key,date);
  }
  if(after){
    for(const field of ['reversedAt','voidedAt','removedAt','cancelledAt','confirmedAt','rejectedAt','deliveredAt','sentAt','receivedAt'])if(after[field]&&after[field]!==before?.[field])date=savedDay(after,field,date);
  }
  if(target.type==='CHEQUE_HOLDING'){
    const history=[...group].reverse().find(change=>change.sourceType==='cheque_status_changes'&&change.after);
    if(history)date=savedDay(history.after as StoredRow,'businessDate',date);
  }
  if(target.type==='SALE_RETURN'){
    const reversal=[...group].reverse().map(change=>change.after as StoredRow|null).find(row=>row&&text(row,'reversesReturnId')===target.id);
    if(reversal)date=savedDay(reversal,'returnDate',date);
  }
  return date;
}

/** Flush only after the caller's complete business aggregate, in its SERIALIZABLE transaction. */
export async function captureAccountingTransaction(tx:Prisma.TransactionClient){
  const transactionId=(await tx.$queryRaw<Array<{id:string}>>`SELECT txid_current()::text AS id`)[0].id;
  const changes=await tx.accountingSourceChange.findMany({where:{transactionId,coveredBy:null},orderBy:{ordinal:'asc'}});
  if(!changes.length)return;
  // After the opening every capture fails hard: the business write rolls back with the bilingual message.
  if((await tx.accountingSettings.findUnique({where:{id:1},select:{openingEntryId:true}}))?.openingEntryId){await flushChanges(tx,changes,'transaction');return;}
  // Before it, a capture error never stops a sale, payment or edit. Only the capture rolls back; the raw
  // trigger rows stay uncovered, so completeness lists them, the opening preview waits for them, and the
  // sweep ("Retry capture") rebuilds them. SERIALIZABLE orders this against a concurrent opening post.
  await tx.$executeRawUnsafe('SAVEPOINT accounting_capture');
  try{
    await flushChanges(tx,changes,'transaction');
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT accounting_capture');
  }catch(error){
    if(isSerializationConflict(error))throw error;
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT accounting_capture');
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT accounting_capture');
    const message=(error instanceof Error?error.message:String(error)).slice(0,2000);
    await tx.accountingCaptureFailure.create({data:{transactionId,sourceType:changes[0].sourceType,sourceId:changes[0].sourceId,changeCount:changes.length,message}});
    logger.warn(`Accounting capture failed before the opening; the change was kept and waits for a retry (${changes[0].sourceType}, ${changes.length} change(s)): ${message}`);
  }
}

export interface SweepResult{transactions:number;changes:number;remaining:number;failures:Array<{transactionId:string;changes:number;message:string}>}
/**
 * Covers raw changes that no capture flushed: SQL run outside the app's money
 * transactions (bundled data migrations, maintenance repairs, manual edits).
 * Each earlier transaction is re-evaluated against the rows as they are now
 * ("after" is read live, "before" is the first uncovered snapshot), so a later
 * capture of the same source is never undone by a stale snapshot. Changes with
 * no ledger effect become one NO_MONETARY_EFFECT coverage event; changes with
 * one post (or wait for the opening); an unreadable source is kept as a
 * NEEDS_REVIEW event instead of being dropped. A failing transaction is rolled
 * back to its savepoint and reported; the rest of the sweep continues.
 */
export async function sweepUncoveredChanges(tx:Prisma.TransactionClient,options:{transactionId?:string;maxTransactions?:number}={}):Promise<SweepResult>{
  const limit=options.maxTransactions??200;
  const pending=await tx.$queryRaw<Array<{transactionId:string;count:bigint}>>`
    SELECT c."transactionId", count(*) AS count FROM accounting_source_changes c
    WHERE NOT EXISTS(SELECT 1 FROM accounting_event_changes e WHERE e."changeId"=c.id)
      AND (${options.transactionId??null}::text IS NULL OR c."transactionId"=${options.transactionId??null}::text)
    GROUP BY c."transactionId" ORDER BY min(c.ordinal) LIMIT ${limit}`;
  const result:SweepResult={transactions:0,changes:0,remaining:0,failures:[]};
  for(const {transactionId,count} of pending){
    const changes=await tx.accountingSourceChange.findMany({where:{transactionId,coveredBy:null},orderBy:{ordinal:'asc'}});
    if(!changes.length)continue;
    const failure=await tx.accountingCaptureFailure.findFirst({where:{transactionId,resolvedAt:null},orderBy:{failedAt:'asc'},select:{id:true}});
    await tx.$executeRawUnsafe('SAVEPOINT accounting_sweep');
    try{
      await flushChanges(tx,changes,'sweep',{failureId:failure?.id??null});
      await tx.accountingCaptureFailure.updateMany({where:{transactionId,resolvedAt:null},data:{resolvedAt:new Date()}});
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT accounting_sweep');
      result.transactions++;result.changes+=changes.length;
    }catch(error){
      if(isSerializationConflict(error))throw error;
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT accounting_sweep');
      result.failures.push({transactionId,changes:Number(count),message:error instanceof Error?error.message:String(error)});
    }
  }
  const [left]=await tx.$queryRaw<Array<{count:bigint}>>`SELECT count(*) AS count FROM accounting_source_changes c
    WHERE NOT EXISTS(SELECT 1 FROM accounting_event_changes e WHERE e."changeId"=c.id)
      AND (${options.transactionId??null}::text IS NULL OR c."transactionId"=${options.transactionId??null}::text)`;
  result.remaining=Number(left.count);
  return result;
}

/** Builds one source's position from the rows; an unreadable source returns diagnostics instead of throwing. */
async function buildTargetPosition(ctx:SourceContext,target:Owner,changes:AccountingSourceChange[],after:StoredRow|null,before:StoredRow|null){
  let lines:JournalLineInput[]=[],beforeLines:JournalLineInput[]=[],diagnostics:string[]=[];
  const valuation=valuationTypes.has(target.type);
  if(valuation)ctx.armValuationSavepoint();
  try{
    beforeLines=await position(ctx,target,'before');lines=preserveHistoricalDimensions(await position(ctx,target,'after'),await ctx.priorPosition(target.type,target.id));
    if(target.table==='cash_boxes'){
      const delta=new D(text(after??{},'balance','0')).minus(text(before??{},'balance','0'));
      const entries=changes.filter(change=>change.sourceType==='treasury_entries'&&text((change.after??change.before) as StoredRow,'boxId')===target.id);
      const movement=entries.reduce((sum,change)=>{const row=change.after as StoredRow|null;return row?sum.plus(text(row,'amount')):sum;},new D(0));
      if(!delta.eq(movement))diagnostics.push('Cash balance change has no matching treasury entries / تغير رصيد الصندوق دون حركات خزينة مطابقة');
    }else if(!supportedTypes.has(target.type)&&!passiveTables.has(target.table)){
      diagnostics.push(`Source adapter required / يلزم ربط المصدر: ${target.table}`);
    }
  }catch(error){if(isSerializationConflict(error))throw error;if(valuation)await ctx.settleValuationSavepoint(false);diagnostics=[error instanceof Error?error.message:'Invalid stored source / مصدر محفوظ غير صالح'];}
  if(valuation)await ctx.settleValuationSavepoint(true);
  return {lines,beforeLines,diagnostics};
}

async function flushChanges(tx:Prisma.TransactionClient,changes:AccountingSourceChange[],mode:'transaction'|'sweep',late:{failureId:string|null}|null=null){
  const ctx=new SourceContext(tx,changes,{liveAfter:mode==='sweep'}),groups=new Map<string,{target:Owner;changes:AccountingSourceChange[]}>();
  for(const change of changes){
    const targets=[await owner(ctx,change),...await dependentOwners(ctx,change)];
    for(const target of targets){const key=`${target.type}:${target.id}`,group=groups.get(key)??{target,changes:[]};if(!group.changes.some(row=>row.id===change.id))group.changes.push(change);groups.set(key,group);}
  }
  await ctx.primeSourceStates([...groups.values()].map(group=>group.target));
  // Sources that have never had, and still have no, accounting effect share one
  // coverage event per flush; their raw before/after rows stay immutable in
  // accounting_source_changes. This keeps bulk zero-value writes bounded.
  const links:Array<{changeId:string;eventId:string}>=[];
  // Settings cannot change inside one flush: lock and read them once.
  let settingsRead:ReturnType<typeof lockAccountingSettings>|undefined;
  const lockedSettings=()=>settingsRead??=lockAccountingSettings(tx);
  const unaffected:Array<{target:Owner;changes:AccountingSourceChange[];businessDate:string}>=[];
  for(const {target,changes:group} of groups.values()){
    ctx.beginEvidence();
    const after=await ownerRow(ctx,target,'after'),before=await ownerRow(ctx,target,'before');
    const {lines,beforeLines,diagnostics}=await buildTargetPosition(ctx,target,changes,after,before);
    const last=group.at(-1)!;
    const businessDate=eventBusinessDate(ctx,target,group,after,before);
    if(!lines.length&&!beforeLines.length&&!diagnostics.length&&await ctx.priorPosition(target.type,target.id)===null){unaffected.push({target,changes:group,businessDate});continue;}
    // Rebuilt from the rows as they are now: if a row moved on since the change was written,
    // the late snapshot is not what the sale saw, so it waits for an admin instead of posting.
    if(late)for(const key of await movedOnSince(ctx,group))diagnostics.push(`Re-captured late and ${key} changed since; review / أعيد الالتقاط متأخرًا وتغير ${key} منذ ذلك؛ يلزم المراجعة`);
    const kind=target.type==='IMPORT_PAYMENT'||after&&text(after,'sourceCustomerImportId')||lines.some(item=>item.description==='Duplicate balance removed / إزالة رصيد مكرر')?'OPENING_CORRECTION':'AUTO';
    const event=await AccountingService.capture(tx,{...(late?{recapturedLate:late}:{}),sourceType:target.type,sourceId:target.id,sourceEvent:'POSITION',captureKey:`${last.transactionId}:${last.ordinal}`,businessDate,kind,createdById:await ctx.actor(...[...group].reverse().flatMap(change=>[change.after as StoredRow|null,change.before as StoredRow|null]),after,before),memo:`${target.type} / حركة محاسبية`,lines,beforeLines,diagnostics,sourceSnapshot:{records:await ctx.evidence(),changes:JSON.parse(JSON.stringify(group,(_,value)=>typeof value==='bigint'?value.toString():value))} as Prisma.InputJsonValue});
    links.push(...group.map(change=>({changeId:change.id,eventId:event.id})));
    if(diagnostics.length&&mode==='transaction'){const settings=await lockedSettings();if(settings.openingEntryId)throw accountingError(`The stored accounting source needs admin review; nothing was saved (${target.type})`,`يحتاج المصدر المحاسبي المحفوظ إلى مراجعة المسؤول؛ لم يتم الحفظ`,{diagnostics});}
    // A swept source that needs review stays a NEEDS_REVIEW event: completeness lists it and month close waits for it.
    if(diagnostics.length&&mode==='sweep')continue;
    await AccountingService.post(tx,event,{settings:await lockedSettings()});
  }
  if(unaffected.length){
    const all=unaffected.flatMap(item=>item.changes),first=changes[0],last=changes.at(-1)!;
    const businessDate=unaffected.map(item=>item.businessDate).sort()[0];
    const event=await AccountingService.capture(tx,{...(late?{recapturedLate:late}:{}),sourceType:'NO_MONETARY_EFFECT',sourceId:`${first.transactionId}:${first.ordinal}`,sourceEvent:'COVERAGE',captureKey:`${last.transactionId}:${last.ordinal}`,businessDate,
      createdById:await ctx.actor(...[...all].reverse().flatMap(change=>[change.after as StoredRow|null,change.before as StoredRow|null])),memo:'No accounting effect / لا أثر محاسبي',lines:[],beforeLines:[],
      sourceSnapshot:{targets:unaffected.map(item=>({sourceType:item.target.type,sourceId:item.target.id,businessDate:item.businessDate,changeIds:item.changes.map(change=>change.id)}))} as Prisma.InputJsonValue});
    links.push(...[...new Set(all.map(change=>change.id))].map(changeId=>({changeId,eventId:event.id})));
    await AccountingService.post(tx,event,{settings:await lockedSettings()});
  }
  await writeValuationPools(ctx);
  // One insert links every change to its event; until it runs nothing in this flush reads the links.
  if(links.length)await tx.accountingEventChange.createMany({data:links,skipDuplicates:true});
}

const stable=(value:unknown):string=>value&&typeof value==='object'?Array.isArray(value)?`[${value.map(stable).join(',')}]`:`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stable((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value??null);
/** Rows of the group whose live state differs from the last saved trigger "after" snapshot. */
async function movedOnSince(ctx:SourceContext,group:AccountingSourceChange[]){
  const moved:string[]=[],seen=new Set<string>();
  for(const change of [...group].reverse()){
    const key=`${change.sourceType}:${change.sourceId}`;
    if(seen.has(key))continue;seen.add(key);
    if(stable(await ctx.get(change.sourceType as SourceTable,change.sourceId,'after'))!==stable(change.after))moved.push(key);
  }
  return moved;
}

/**
 * Admin answer to a NEEDS_REVIEW event: build the source again from the rows as
 * they are now and post it as a new event. Posting reverses the source's last
 * posted entry and posts the new position, so no posted entry is edited. The
 * reviewed event must be its source's latest; if the source still cannot be
 * built cleanly, nothing is saved.
 */
export async function rebuildReviewEvent(tx:Prisma.TransactionClient,input:{eventId:string;userId:string}){
  const event=await tx.accountingEvent.findUnique({where:{id:input.eventId},include:{journals:{select:{id:true}},resolution:{select:{id:true}},changes:{include:{change:true}}}});
  if(!event)throw accountingError('Accounting event not found','الحدث المحاسبي غير موجود');
  const snapshot=event.snapshot as unknown as StoredAccountingSnapshot;
  if(!snapshot.diagnostics?.length||event.journals.length||event.resolution)throw accountingError('Only an unresolved event that needs review can be rebuilt','لا يمكن إعادة بناء إلا حدث غير محلول يحتاج إلى مراجعة');
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${event.sourceType}:${event.sourceId}`},0))::text`;
  const key={sourceType:event.sourceType,sourceId:event.sourceId};
  const state=await tx.accountingSourceState.findUnique({where:{sourceType_sourceId:key}});
  if((state?.snapshot as {eventId?:string}|undefined)?.eventId!==event.id)throw accountingError('A later event exists for this source; it cannot be rebuilt here','يوجد حدث لاحق لهذا المصدر؛ لا يمكن إعادة بنائه هنا');
  const changes=event.changes.map(link=>link.change).sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));
  if(!changes.length)throw accountingError('This event has no saved changes to rebuild from','لا توجد تغييرات محفوظة لإعادة البناء منها');
  // The rebuilt event starts from the position before the reviewed one, which never posted.
  await tx.accountingSourceState.update({where:{sourceType_sourceId:key},data:{snapshot:{lines:snapshot.beforeLines,captureKey:`rebuild-base:${event.id}`,eventId:event.id} as unknown as Prisma.InputJsonValue}});
  const ctx=new SourceContext(tx,changes,{liveAfter:true});
  let target:Owner|undefined;
  for(const change of changes){
    target=[await owner(ctx,change),...await dependentOwners(ctx,change)].find(item=>item.type===event.sourceType&&item.id===event.sourceId);
    if(target)break;
  }
  if(!target)throw accountingError('This source cannot be rebuilt; accept it as having no ledger effect instead','لا يمكن إعادة بناء هذا المصدر؛ اقبله بلا أثر محاسبي بدلًا من ذلك');
  await ctx.primeSourceStates([target]);
  ctx.beginEvidence();
  const after=await ownerRow(ctx,target,'after'),before=await ownerRow(ctx,target,'before');
  const {lines,diagnostics}=await buildTargetPosition(ctx,target,changes,after,before);
  if(diagnostics.length)throw accountingError(`The source still needs review: ${diagnostics.join('; ')}`,`لا يزال المصدر يحتاج إلى مراجعة: ${diagnostics.join('؛ ')}`);
  const rebuilt=await AccountingService.capture(tx,{sourceType:event.sourceType,sourceId:event.sourceId,sourceEvent:'POSITION',captureKey:`rebuild:${event.id}`,
    businessDate:prismaDateToBusinessDate(event.businessDate),kind:event.kind as CaptureInput["kind"],createdById:event.createdById??input.userId,memo:`${event.sourceType} / حركة محاسبية (rebuilt / أعيد بناؤه)`,
    lines,beforeLines:snapshot.beforeLines,sourceSnapshot:{records:await ctx.evidence(),rebuiltFrom:event.id} as Prisma.InputJsonValue});
  await writeValuationPools(ctx);
  const posted=await AccountingService.post(tx,rebuilt);
  await tx.accountingEventResolution.create({data:{eventId:event.id,action:'REBUILT',newEventId:rebuilt.id,userId:input.userId}});
  return {eventId:event.id,newEventId:rebuilt.id,status:posted.status,entryIds:posted.entryIds};
}
