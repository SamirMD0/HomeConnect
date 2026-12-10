import type { AccountingSourceChange, Prisma } from '@prisma/client';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';
import { AccountingService } from './accounting.service';
import { accountingError, AccountingDecimal as D } from './money';
import { SourceContext, savedDay, text, type SourceTable, type StoredRow } from './source-context';
import { chequeHoldingPosition, exchangePosition, expensePosition, shortageWriteOffPosition, voucherPosition } from './treasury-sources';
import type { JournalLineInput } from './types';
import {isSerializationConflict} from '../financial/infrastructure/serialization';

type Owner={table:SourceTable;id:string;type:string};
async function voucherOwner(ctx:SourceContext,id:string):Promise<Owner>{
  const row=await ctx.get('treasury_vouchers',id)??await ctx.get('treasury_vouchers',id,'before');
  if(row&&['EXPENSE','CURRENCY_EXCHANGE'].includes(text(row,'sourceType')))return {table:text(row,'sourceType')==='EXPENSE'?'expenses':'currency_exchanges',id:text(row,'sourceId'),type:text(row,'sourceType')};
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
  return {table,id,type:table.toUpperCase()};
}

async function position(ctx:SourceContext,target:Owner,phase:'before'|'after'):Promise<JournalLineInput[]>{
  const row=await ctx.get(target.table,target.id,phase);
  switch(target.type){
    case 'EXPENSE':return expensePosition(ctx,row,phase);
    case 'CURRENCY_EXCHANGE':return exchangePosition(ctx,row,phase);
    case 'TREASURY_VOUCHER':return voucherPosition(ctx,row,phase);
    case 'CHEQUE_HOLDING':return chequeHoldingPosition(ctx,row,phase);
    case 'SHORTAGE_WRITE_OFF':return shortageWriteOffPosition(ctx,row,phase);
    default:return [];
  }
}
const passiveTables=new Set(['cash_boxes','treasury_daily_closes','staff_shortages','cheque_status_changes','customers','installments','sales_order_items','sales_return_items','sales_return_receivable_allocations','supplier_purchase_lines','supplier_receiving_items','stock_transfer_lines']);

/** Flush only after the caller's complete business aggregate, in its SERIALIZABLE transaction. */
export async function captureAccountingTransaction(tx:Prisma.TransactionClient){
  const transactionId=(await tx.$queryRaw<Array<{id:string}>>`SELECT txid_current()::text AS id`)[0].id;
  const changes=await tx.accountingSourceChange.findMany({where:{transactionId,coveredBy:null},orderBy:{ordinal:'asc'}});
  if(!changes.length)return;
  const ctx=new SourceContext(tx,changes),groups=new Map<string,{target:Owner;changes:AccountingSourceChange[]}>();
  for(const change of changes){const target=await owner(ctx,change),key=`${target.type}:${target.id}`,group=groups.get(key)??{target,changes:[]};group.changes.push(change);groups.set(key,group);}
  for(const {target,changes:group} of groups.values()){
    ctx.beginEvidence();
    const after=await ctx.get(target.table,target.id),before=await ctx.get(target.table,target.id,'before');
    let lines:JournalLineInput[]=[],beforeLines:JournalLineInput[]=[],diagnostics:string[]=[];
    try{
      beforeLines=await position(ctx,target,'before');lines=await position(ctx,target,'after');
      if(target.table==='cash_boxes'){
        const delta=new D(text(after??{},'balance','0')).minus(text(before??{},'balance','0'));
        const entries=changes.filter(change=>change.sourceType==='treasury_entries'&&text((change.after??change.before) as StoredRow,'boxId')===target.id);
        const movement=entries.reduce((sum,change)=>{const row=change.after as StoredRow|null;return row?sum.plus(text(row,'amount')):sum;},new D(0));
        if(!delta.eq(movement))diagnostics.push('Cash balance change has no matching treasury entries / تغير رصيد الصندوق دون حركات خزينة مطابقة');
      }else if(!['EXPENSE','CURRENCY_EXCHANGE','TREASURY_VOUCHER','CHEQUE_HOLDING','SHORTAGE_WRITE_OFF'].includes(target.type)&&!passiveTables.has(target.table)){
        diagnostics.push(`Source adapter required / يلزم ربط المصدر: ${target.table}`);
      }
    }catch(error){if(isSerializationConflict(error))throw error;diagnostics=[error instanceof Error?error.message:'Invalid stored source / مصدر محفوظ غير صالح'];}
    const last=group.at(-1)!;
    let fallback=prismaDateToBusinessDate(last.businessDate);
    for(const field of ['reversedAt','voidedAt','cancelledAt','confirmedAt','rejectedAt'])if(after&&after[field]&&after[field]!==before?.[field])fallback=savedDay(after,field,fallback);
    const businessDate=target.type==='TREASURY_VOUCHER'&&after&&text(after,'type')==='TRANSFER'&&text(after,'status')==='POSTED'?savedDay(after,'confirmedAt',fallback):fallback;
    const event=await AccountingService.capture(tx,{sourceType:target.type,sourceId:target.id,sourceEvent:'POSITION',captureKey:`${last.transactionId}:${last.ordinal}`,businessDate,createdById:await ctx.actor(after,before),memo:`${target.type} / حركة محاسبية`,lines,beforeLines,diagnostics,sourceSnapshot:{records:await ctx.evidence(),changes:JSON.parse(JSON.stringify(group,(_,value)=>typeof value==='bigint'?value.toString():value))} as Prisma.InputJsonValue});
    await tx.accountingEventChange.createMany({data:group.map(change=>({changeId:change.id,eventId:event.id}))});
    if(diagnostics.length){const settings=await tx.accountingSettings.findUniqueOrThrow({where:{id:1}});if(settings.openingEntryId)throw accountingError(`The stored accounting source needs admin review; nothing was saved (${target.type})`,`يحتاج المصدر المحاسبي المحفوظ إلى مراجعة المسؤول؛ لم يتم الحفظ`,{diagnostics});}
    await AccountingService.post(tx,event);
  }
}
