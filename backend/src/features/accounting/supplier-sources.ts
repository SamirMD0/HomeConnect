import {AccountingDecimal as D} from './money';
import {accountingLine as line,currency,decimal as dec,SourceContext,text,type Phase,type StoredRow} from './source-context';
import {invoiceFacts} from './supplier-values';
import {advanceValuationPool} from './valuation-pools';
import type {JournalLineInput} from './types';

const signedLine=(key:string,value:InstanceType<typeof D>,branch:string,description:string,dimensions:Partial<JournalLineInput>={})=>line(key,value.gte(0)?'DEBIT':'CREDIT',value.abs(),value.abs(),'USD','1',branch,description,dimensions);
export async function supplierPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||text(row,'type')==='SUPPLIER_PAYMENT')return [];
  const id=text(row,'id'),facts=await invoiceFacts(ctx,row,phase),branch=text(row,'branchId'),dims={supplierId:text(row,'supplierId')};
  let grni=facts.grni.mul(facts.sign).toDecimalPlaces(2);
  if(phase==='after'){
    const prior=await ctx.priorPosition('SUPPLIER_TRANSACTION',id),before=await invoiceFacts(ctx,await ctx.get('supplier_transactions',id,'before'),'before');
    const old=prior?prior.filter(item=>item.accountKey==='GOODS_RECEIVED_UNBILLED').reduce((sum,item)=>sum.plus(new D(item.amountUsd).mul(item.side==='DEBIT'?1:-1)),new D(0)):before.grni.mul(before.sign).toDecimalPlaces(2);
    const delta=facts.grni.mul(facts.sign).minus(before.grni.mul(before.sign));
    const allocated=delta.eq(0)?new D(0):await advanceValuationPool(ctx,'GOODS_RECEIVED_UNBILLED',delta.negated());
    grni=old.minus(allocated);
  }
  const nativeGoods=currency(row)==='LBP'?facts.grni.abs().mul(dec(row,'exchangeRate','1')).toDecimalPlaces(0):grni.abs();
  const result=facts.sign&&nativeGoods.gt(0)?line('GOODS_RECEIVED_UNBILLED',grni.eq(0)?facts.sign>0?'DEBIT':'CREDIT':grni.gt(0)?'DEBIT':'CREDIT',grni.abs(),nativeGoods,currency(row),dec(row,'exchangeRate','1'),branch,'Goods clearing / تسوية البضائع',dims):signedLine('GOODS_RECEIVED_UNBILLED',grni,branch,'Goods clearing cent allocation / تخصيص سنتات تسوية البضائع',dims);
  let expenseTotal=new D(0),allocated=new D(0),cumulative=new D(0);
  for(const expense of facts.expenses){
    cumulative=cumulative.plus(expense.exactUsd);
    const next=cumulative.toDecimalPlaces(2),book=next.minus(allocated);allocated=next;
    expenseTotal=expenseTotal.plus(book.mul(facts.sign));
    result.push(...line(expense.accountKey,facts.sign>0?'DEBIT':'CREDIT',book,expense.native,currency(row),dec(row,'exchangeRate','1'),branch,expense.description,{...dims,accountId:expense.accountId}));
  }
  const payable=dec(row,'baseAmount').mul(facts.sign),difference=payable.minus(grni).minus(expenseTotal);
  if(difference.abs().gt('0.05')){
    const nonStock=facts.grni.eq(0)&&facts.expenses.length>0;
    const accountId=nonStock&&new Set(facts.expenses.map(item=>item.accountId??item.accountKey)).size===1?facts.expenses[0].accountId:undefined;
    result.push(...signedLine(nonStock?'OTHER_EXPENSES':'COGS',difference,branch,nonStock?'Invoice amount adjustment / تعديل مبلغ الفاتورة':'purchase price difference / فرق سعر شراء',{...dims,accountId}));
  }
  if(facts.sign)result.push(...line('SUPPLIER_PAYABLE',facts.sign>0?'CREDIT':'DEBIT',dec(row,'baseAmount'),dec(row,'amount'),currency(row),dec(row,'exchangeRate','1'),branch,'Supplier invoice / فاتورة مورد',dims));
  return result;
}
