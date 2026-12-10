import {AccountingDecimal as D,accountingError} from './money';
import {currency,decimal as dec,SourceContext,text,type Phase,type StoredRow} from './source-context';

export interface InvoiceExpense {accountKey:string;accountId?:string;exactUsd:InstanceType<typeof D>;native:InstanceType<typeof D>;description:string}
export interface InvoiceFacts {grni:InstanceType<typeof D>;expenses:InvoiceExpense[];sign:number}
const cache=new WeakMap<SourceContext,Map<string,Promise<InvoiceFacts>>>();
export function invoiceFacts(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<InvoiceFacts>{
  if(!row||text(row,'status')==='REMOVED'||text(row,'type')==='SUPPLIER_PAYMENT')return Promise.resolve({grni:new D(0),expenses:[],sign:0});
  let entries=cache.get(ctx);if(!entries){entries=new Map();cache.set(ctx,entries);}
  const key=`${phase}:${text(row,'id')}`;
  if(!entries.has(key))entries.set(key,build(ctx,row,phase));
  return entries.get(key)!;
}
async function build(ctx:SourceContext,row:StoredRow,phase:Phase):Promise<InvoiceFacts>{
  const sign=text(row,'direction')==='INCREASE_OWED'?1:-1,rate=currency(row)==='USD'?new D(1):dec(row,'exchangeRate','1');
  const lines=(await ctx.list('supplier_purchase_lines','supplierTransactionId',text(row,'id'),phase)).sort((a,b)=>Number(text(a,'position'))-Number(text(b,'position'))||text(a,'id').localeCompare(text(b,'id'))),expenses:InvoiceExpense[]=[];
  const gross=lines.reduce((sum,item)=>sum.plus(dec(item,'lineTotalIncVat',text(item,'lineTotal'))),new D(0)),nativeByLine=new Map<string,InstanceType<typeof D>>();
  let cumulative=new D(0),allocated=new D(0);
  for(const item of lines){
    const amount=dec(item,'lineTotalIncVat',text(item,'lineTotal'));cumulative=cumulative.plus(amount);
    const next=!text(row,'supplierReceivingId')&&gross.gt(0)?dec(row,'amount').mul(cumulative).div(gross).toDecimalPlaces(currency(row)==='LBP'?0:2):cumulative;
    nativeByLine.set(text(item,'id'),next.minus(allocated));allocated=next;
  }
  for(const item of lines.filter(item=>text(item,'kind')==='MANUAL')){
    const accountId=text(item,'ledgerAccountId')||undefined;
    if(accountId){const account=await ctx.tx.ledgerAccount.findUnique({where:{id:accountId}});if(!account?.isActive||!account.isPostable||account.accountClass!==6||account.isControl)throw accountingError('Choose an active expense leaf for the manual invoice line','اختر حساب مصروف نهائيًا نشطًا لسطر الفاتورة اليدوي');}
    const native=nativeByLine.get(text(item,'id'))!;
    expenses.push({accountKey:'OTHER_EXPENSES',accountId,exactUsd:native.div(rate).toDecimalPlaces(6),native,description:text(item,'description','Non-stock expense / مصروف غير مخزني')});
  }
  let grni=new D(0);
  const grniRule=await ctx.tx.postingRule.findUniqueOrThrow({where:{systemKey:'GOODS_RECEIVED_UNBILLED'}});
  const selected=text(row,'counterAccountId');
  if(selected&&selected!==grniRule.accountId){
    const account=await ctx.tx.ledgerAccount.findUnique({where:{id:selected}});
    if(!account?.isActive||!account.isPostable||account.isControl||text(row,'supplierReceivingId')||lines.length)throw accountingError('Review the supplier adjustment counter-account','راجع الحساب المقابل لتسوية المورد');
    expenses.push({accountKey:'SUPPLIER_OFFSET',accountId:selected,exactUsd:dec(row,'baseAmount'),native:dec(row,'amount'),description:'Supplier balance adjustment / تسوية رصيد مورد'});
  }else if(text(row,'supplierReceivingId')){
    for(const item of await ctx.list('supplier_receiving_items','receivingId',text(row,'supplierReceivingId'),phase)){
      const movement=await ctx.get('stock_movements',text(item,'stockMovementId'),phase);
      if(!movement||movement.costUsd==null)throw accountingError('The original receiving cost needs review','تحتاج كلفة الاستلام الأصلية إلى مراجعة');
      grni=grni.plus(dec(movement,'costUsd'));
    }
    for(const adjustment of await ctx.list('inventory_cost_adjustments','referenceId',text(row,'id'),phase))if(text(adjustment,'kind')==='COST_ADJUSTMENT')grni=grni.plus(dec(adjustment,'amountUsd'));
  }else if(!lines.length||lines.some(item=>text(item,'kind')!=='MANUAL'))grni=dec(row,'amount').minus(expenses.reduce((sum,item)=>sum.plus(item.native),new D(0))).div(rate).toDecimalPlaces(6);
  return {grni,expenses,sign};
}

/** Current exact goods-clearing control, before cent allocation. */
export async function currentGrniExact(ctx:SourceContext){
  const rule=await ctx.tx.postingRule.findUniqueOrThrow({where:{systemKey:'GOODS_RECEIVED_UNBILLED'}});
  const rows=await ctx.tx.$queryRaw<Array<{amount:string}>>`
    SELECT (COALESCE((SELECT sum("costUsd") FROM stock_movements WHERE "movementType"::text IN ('PURCHASE_RECEIPT','PURCHASE_RECEIPT_REVERSAL')),0)
      +COALESCE((SELECT sum(a."amountUsd") FROM inventory_cost_adjustments a WHERE a.kind::text='COST_ADJUSTMENT' AND EXISTS(SELECT 1 FROM supplier_transactions t WHERE t.id=a."referenceId")),0)
      -COALESCE(sum((CASE WHEN s.direction::text='INCREASE_OWED' THEN 1 ELSE -1 END)*
        CASE WHEN s."counterAccountId" IS NOT NULL AND s."counterAccountId"<>${rule.accountId}::uuid THEN 0
          WHEN s."supplierReceivingId" IS NOT NULL THEN
            COALESCE((SELECT sum(m."costUsd") FROM supplier_receiving_items i JOIN stock_movements m ON m.id=i."stockMovementId" WHERE i."receivingId"=s."supplierReceivingId"),0)
            +COALESCE((SELECT sum(a."amountUsd") FROM inventory_cost_adjustments a WHERE a."referenceId"=s.id AND a.kind='COST_ADJUSTMENT'),0)
          WHEN EXISTS(SELECT 1 FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id)
            AND NOT EXISTS(SELECT 1 FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id AND p.kind::text<>'MANUAL') THEN 0
          ELSE round((s.amount-COALESCE((
            SELECT sum(round(s.amount*q.running/nullif(q.total,0),CASE WHEN s.currency::text='LBP' THEN 0 ELSE 2 END)
              -round(s.amount*(q.running-q."lineTotalIncVat")/nullif(q.total,0),CASE WHEN s.currency::text='LBP' THEN 0 ELSE 2 END))
            FROM (SELECT p.kind,p."lineTotalIncVat",sum(p."lineTotalIncVat") OVER(ORDER BY p.position,p.id) AS running,sum(p."lineTotalIncVat") OVER() AS total FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id) q WHERE q.kind::text='MANUAL'
          ),0))/(CASE WHEN s.currency::text='USD' THEN 1 ELSE s."exchangeRate" END),6) END),0))::text AS amount
    FROM supplier_transactions s WHERE s.status::text='ACTIVE' AND s.type::text<>'SUPPLIER_PAYMENT'`;
  return new D(rows[0].amount);
}
