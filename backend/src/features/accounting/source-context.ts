import type { AccountingSourceChange, Prisma } from '@prisma/client';
import { getBusinessTimezone, prismaDateToBusinessDate, timestampToBusinessDate } from '../financial/domain/business-date';
import { accountingError, AccountingDecimal as D } from './money';
import type { JournalLineInput } from './types';

export const sourceTables = ['cash_boxes','treasury_vouchers','treasury_entries','treasury_daily_closes','staff_shortages','staff_shortage_write_offs','expenses','currency_exchanges','cheques','cheque_status_changes','customer_advances','customer_advance_applications','customer_advance_refunds','payments','payment_allocations','debts','installment_plans','installments','prepaid_purchases','customer_credits','customer_credit_applications','customers','sales_orders','sales_order_items','sales_order_stock_fulfillments','sales_returns','sales_return_items','sales_return_receivable_allocations','supplier_transactions','supplier_purchase_lines','supplier_receivings','supplier_receiving_items','products','stock_movements','inventory_cost_adjustments','stock_transfers','stock_transfer_lines'] as const;
export type SourceTable=typeof sourceTables[number];
const readableTables:readonly string[]=[...sourceTables,'expense_categories','cash_refunds'];
export type ReadableTable=SourceTable|'expense_categories'|'cash_refunds';
export type StoredRow=Record<string,Prisma.JsonValue>;
export type Phase='before'|'after';
export const text=(row:StoredRow,key:string,fallback='')=>row[key]==null?fallback:String(row[key]);
export const decimal=(row:StoredRow,key:string,fallback='0')=>new D(text(row,key,fallback));
export const currency=(row:StoredRow,key='currency')=>text(row,key,'USD') as 'USD'|'LBP';
export function savedDay(row:StoredRow,key:string,fallback:string):string {
  const value=text(row,key);
  if (!value) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return timestampToBusinessDate(getBusinessTimezone(),new Date(/Z$|[+-]\d\d:\d\d$/.test(value)?value:`${value}Z`));
}
export function nativeUsd(amount:Prisma.Decimal|string,cur:'USD'|'LBP',rate:Prisma.Decimal|string) {
  return new D(amount.toString()).div(cur==='USD'?'1':rate.toString()).toDecimalPlaces(2,PrismaRounding);
}
const PrismaRounding=D.ROUND_HALF_UP;
export function accountingLine(accountKey:string,side:'DEBIT'|'CREDIT',usd:Prisma.Decimal|string,native:Prisma.Decimal|string,cur:'USD'|'LBP',rate:Prisma.Decimal|string,branchId:string,description:string,dimensions:Partial<JournalLineInput>={}):JournalLineInput[] {
  const amount=new D(native.toString());
  if (amount.eq(0)) return [];
  if (amount.lt(0)) throw accountingError('Stored accounting amounts need review','تحتاج المبالغ المحاسبية المحفوظة إلى مراجعة');
  return [{accountKey,side,amountUsd:new D(usd.toString()).toFixed(2),nativeAmount:amount.toFixed(cur==='LBP'?0:2),currency:cur,exchangeRate:new D(rate.toString()).toFixed(6),branchId,description,...dimensions}];
}
export function withSettlementFx(lines:JournalLineInput[],branchId:string,description='Exchange difference / فرق صرف'):JournalLineInput[] {
  const net=lines.reduce((sum,line)=>sum.plus(new D(line.amountUsd).mul(line.side==='DEBIT'?1:-1)),new D(0));
  if (net.eq(0)) return lines;
  return [...lines,...accountingLine(net.gt(0)?'FX_GAIN':'FX_LOSS',net.gt(0)?'CREDIT':'DEBIT',net.abs(),net.abs(),'USD','1',branchId,description)];
}

/** Reconstructs the transaction's first-before and final-after aggregate, never intermediate rows. */
export class SourceContext {
  readonly groups=new Map<string,AccountingSourceChange[]>();
  private rows=new Map<string,Promise<StoredRow|null>>();
  private evidenceKeys=new Set<string>();
  private valuationFacts=new Map<string,Prisma.InputJsonValue>();
  private sourceStates=new Map<string,Promise<JournalLineInput[]|null>>();
  private audits?:Promise<Array<{id:string;actorId:string;source:string;record:StoredRow}>>;
  /** liveAfter: the changes are from finished transactions; their final state is the row as it is now. */
  private readonly liveAfter:boolean;
  constructor(readonly tx:Prisma.TransactionClient,readonly changes:AccountingSourceChange[],options:{liveAfter?:boolean}={}) {
    this.liveAfter=options.liveAfter??false;
    for(const change of changes){const key=`${change.sourceType}:${change.sourceId}`;const rows=this.groups.get(key)??[];rows.push(change);this.groups.set(key,rows);}
  }
  changesFor(table:SourceTable,id:string){return this.groups.get(`${table}:${id}`)??[];}
  /** Changed ids whose first-before or final-after row has column=value; reads no rows, records no evidence. */
  changedIdsWhere(table:SourceTable,column:string,value:string){
    return this.ids(table).filter(id=>{const group=this.changesFor(table,id);const before=group[0]?.before as StoredRow|null,after=group.at(-1)?.after as StoredRow|null;return (before&&text(before,column)===value)||(after&&text(after,column)===value);});
  }
  ids(table:ReadableTable){return [...this.groups.keys()].filter(key=>key.startsWith(`${table}:`)).map(key=>key.slice(table.length+1));}
  async get(table:ReadableTable,id:string,phase:Phase='after'):Promise<StoredRow|null> {
    if(!readableTables.includes(table))throw accountingError('Unrecognized accounting source','مصدر محاسبي غير معروف');
    const key=`${phase}:${table}:${id}`;
    this.evidenceKeys.add(key);
    if(!this.rows.has(key))this.rows.set(key,(async()=>{
      const changes=this.groups.get(`${table}:${id}`)??[];
      if(changes.length&&!(this.liveAfter&&phase==='after'))return (phase==='before'?changes[0].before:changes.at(-1)!.after) as StoredRow|null;
      const result=await this.tx.$queryRawUnsafe<Array<{row:StoredRow}>>(`SELECT accounting_decimal_snapshot(to_jsonb(t),$2::regclass) AS row FROM "${table}" t WHERE id=$1::uuid`,id,table);
      return result[0]?.row??null;
    })());
    return this.rows.get(key)!;
  }
  async list(table:ReadableTable,column:string,id:string,phase:Phase='after'):Promise<StoredRow[]> {
    if(!/^[a-zA-Z][a-zA-Z0-9]*$/.test(column) || !readableTables.includes(table))throw accountingError('Invalid accounting source relation','علاقة مصدر محاسبي غير صالحة');
    const found=await this.tx.$queryRawUnsafe<Array<{id:string}>>(`SELECT id FROM "${table}" WHERE "${column}"=$1::${column==='sourceId'?'text':'uuid'}`,id);
    const ids=new Set(found.map(row=>row.id));
    for(const changedId of this.ids(table)){
      const group=this.groups.get(`${table}:${changedId}`)??[];
      if(group.some(change=>text((change.before??{}) as StoredRow,column)===id||text((change.after??{}) as StoredRow,column)===id))ids.add(changedId);
    }
    const rows=await Promise.all([...ids].map(rowId=>this.get(table,rowId,phase)));
    return rows.filter((row):row is StoredRow=>Boolean(row)&&text(row!,column)===id);
  }
  date(table:SourceTable,id:string):string {return prismaDateToBusinessDate(this.changesFor(table,id).at(-1)!.businessDate);}
  async primeSourceStates(targets:Array<{type:string;id:string}>){
    const rows=await this.tx.accountingSourceState.findMany({where:{OR:targets.map(target=>({sourceType:target.type,sourceId:target.id}))}});
    for(const target of targets){const state=rows.find(row=>row.sourceType===target.type&&row.sourceId===target.id);this.sourceStates.set(`${target.type}:${target.id}`,Promise.resolve(state?(state.snapshot as unknown as {lines:JournalLineInput[]}).lines:null));}
  }
  priorPosition(type:string,id:string):Promise<JournalLineInput[]|null>{
    const key=`${type}:${id}`;
    if(!this.sourceStates.has(key))this.sourceStates.set(key,this.tx.accountingSourceState.findUnique({where:{sourceType_sourceId:{sourceType:type,sourceId:id}}}).then(state=>state?(state.snapshot as unknown as {lines:JournalLineInput[]}).lines:null));
    return this.sourceStates.get(key)!;
  }
  async isMergeCancellation(id:string):Promise<boolean>{
    return (await this.auditRecords()).some(row=>{
      const details=row.record.details as StoredRow|undefined;
      return text(row.record,'action')==='CUSTOMER_MERGED'&&Array.isArray(details?.cancelledDebtIds)&&details.cancelledDebtIds.includes(id);
    });
  }
  private auditRecords(){
    this.audits??=this.tx.$queryRaw<Array<{id:string;actorId:string;source:string;record:StoredRow}>>`
      SELECT id::text,"userId"::text AS "actorId",'activity_logs' AS source,to_jsonb(a) AS record,"createdAt" AS at
      FROM activity_logs a WHERE xmin::text=(txid_current()%4294967296)::text AND "createdAt">=(transaction_timestamp() AT TIME ZONE 'UTC')-interval '5 seconds'
      UNION ALL
      SELECT id::text,"correctedById"::text,'financial_correction_audits',to_jsonb(a),"correctedAt"
      FROM financial_correction_audits a WHERE xmin::text=(txid_current()%4294967296)::text AND "correctedAt">=(transaction_timestamp() AT TIME ZONE 'UTC')-interval '5 seconds'
      ORDER BY at DESC,id DESC`;
    return this.audits;
  }
  beginEvidence(){this.evidenceKeys.clear();this.valuationFacts.clear();}
  /**
   * Valuation writes are isolated per source group by a savepoint that is opened
   * only right before the group's first write: a group that writes nothing (a
   * renamed product, a non-money edit) costs no savepoint round trips. Pool rows
   * and the pool lock are cached for the flush and restored with the savepoint.
   */
  private savepoint:'off'|'armed'|'taken'='off';
  private valuationCacheBackup=new Map<string,unknown>();
  valuationCache=new Map<string,unknown>();
  armValuationSavepoint(){this.savepoint='armed';}
  async beforeValuationWrite(){
    if(this.savepoint!=='armed')return;
    await this.tx.$executeRawUnsafe('SAVEPOINT accounting_source_build');
    this.savepoint='taken';this.valuationCacheBackup=new Map(this.valuationCache);
  }
  async settleValuationSavepoint(ok:boolean){
    const taken=this.savepoint==='taken';this.savepoint='off';
    if(!taken)return;
    if(!ok){await this.tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT accounting_source_build');this.valuationCache=this.valuationCacheBackup;}
    await this.tx.$executeRawUnsafe('RELEASE SAVEPOINT accounting_source_build');
  }
  recordValuation(key:string,value:Prisma.InputJsonValue){this.valuationFacts.set(key,value);}
  async evidence(){return {...Object.fromEntries(await Promise.all([...this.evidenceKeys].sort().map(async key=>[key,await this.rows.get(key)]))),actorAudits:this.audits?await this.audits:[],valuationFacts:Object.fromEntries(this.valuationFacts)};}
  async actor(...rows:Array<StoredRow|null|undefined>):Promise<string> {
    const recorded=(await this.auditRecords())[0];
    if(recorded)return recorded.actorId;
    for(const row of rows)if(row)for(const field of ['voidedById','removedById','reversedById','confirmedById','rejectedById','cancelledById','updatedById','closedById','appliedById','refundedById','processedById','receivedById','sentById','openedById','createdById','userId','createdBy']){
      const id=text(row,field);if(/^[a-f\d-]{36}$/i.test(id))return id;
    }
    const actor=await this.tx.user.findFirst({where:{role:'ADMIN',isActive:true,deletedAt:null},orderBy:{createdAt:'asc'},select:{id:true}});
    if(!actor)throw accountingError('An admin must review this accounting source','يجب أن يراجع مسؤول هذا المصدر المحاسبي');
    return actor.id;
  }
}

export async function cashLine(ctx:SourceContext,boxId:string,side:'DEBIT'|'CREDIT',usd:Prisma.Decimal|string,amount:Prisma.Decimal|string,rate:Prisma.Decimal|string,phase:Phase='after',holding:'COLLECT'|'CLEARING'='COLLECT',dimensions:Partial<JournalLineInput>={}):Promise<JournalLineInput[]> {
  const box=await ctx.get('cash_boxes',boxId,phase)??await ctx.get('cash_boxes',boxId,'before');
  if(!box)throw accountingError('The accounting cash box is missing','الصندوق المحاسبي مفقود');
  const cur=currency(box);
  const accountKey=text(box,'kind')==='BANK'?`BANK_${cur}`:text(box,'kind')==='CHEQUE_WALLET'?(holding==='CLEARING'?'CHEQUES_IN_CLEARING':`CHEQUES_TO_COLLECT_${cur}`):`CASH_ON_HAND_${cur}`;
  return accountingLine(accountKey,side,usd,amount,cur,rate,text(box,'branchId'),'Cash movement / حركة صندوق',{...dimensions,cashBoxId:boxId});
}
