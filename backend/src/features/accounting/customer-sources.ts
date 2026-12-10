import {AccountingDecimal as D,accountingError} from './money';
import {accountingLine as line,cashLine,currency,decimal as dec,nativeUsd,SourceContext,text,withSettlementFx,type Phase,type StoredRow} from './source-context';
import type {JournalLineInput} from './types';
import {paymentReceiptLines} from './treasury-sources';

export async function obligationTarget(ctx:SourceContext,row:StoredRow,phase:Phase):Promise<StoredRow>{
  if(text(row,'debtId')){
    const debt=await ctx.get('debts',text(row,'debtId'),phase);
    if(debt)return debt;
  }else if(text(row,'installmentId')){
    const installment=await ctx.get('installments',text(row,'installmentId'),phase);
    const plan=installment?await ctx.get('installment_plans',text(installment,'installmentPlanId'),phase):null;
    if(plan)return plan;
  }
  throw accountingError('The saved obligation is missing','الالتزام المحفوظ مفقود');
}

export async function independentObligationPosition(ctx:SourceContext,table:'debts'|'installment_plans',row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  if(row.cancelledAt||text(row,'status')==='CANCELLED'){
    const prior=await ctx.priorPosition(table==='debts'?'DEBT':'PLAN',text(row,'id'));
    if(prior?.some(item=>item.description==='Duplicate balance removed / إزالة رصيد مكرر'))return prior;
    if(table==='debts'&&await ctx.isMergeCancellation(text(row,'id'))){
      const before=await ctx.get(table,text(row,'id'),'before');
      const original=prior??(before&&!before.cancelledAt?await independentObligationPosition(ctx,table,before,'before'):[]);
      return original.map(item=>item.accountKey==='CUSTOMER_RECEIVABLE'?{...item,accountKey:'OWNER_CAPITAL',accountId:undefined,customerId:null,description:'Duplicate balance removed / إزالة رصيد مكرر'}:item);
    }
    return [];
  }
  if(text(row,'kind')==='PREPAID_PURCHASE'||text(row,'sourceSalesOrderId'))return [];
  const debt=table==='debts',id=text(row,'id');
  if((await ctx.list('sales_orders',debt?'debtId':'installmentPlanId',id,phase)).length)return [];
  if((await ctx.list('prepaid_purchases',debt?'remainderDebtId':'remainderInstallmentPlanId',id,phase)).length)return [];
  const imported=Boolean(text(row,'sourceCustomerImportId'));
  const branch=text(row,'branchId'),amount=dec(row,debt?'originalAmount':'totalAmount'),usd=dec(row,debt?'baseOriginalAmount':'baseTotalAmount'),cur=currency(row),rate=dec(row,'exchangeRate','1'),dims={customerId:text(row,'customerId')};
  return [...line('CUSTOMER_RECEIVABLE','DEBIT',usd,amount,cur,rate,branch,'Obligation recognized / إثبات التزام العميل',dims),...line(imported?'OWNER_CAPITAL':'SALES_REVENUE','CREDIT',usd,amount,cur,rate,branch,imported?'Opening correction / تصحيح رصيد افتتاحي':'Obligation revenue / إيراد التزام العميل',dims)];
}

export async function salePosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||['DRAFT','CANCELLED'].includes(text(row,'fulfillmentStatus')))return [];
  const id=text(row,'id'),branch=text(row,'branchId'),cur=currency(row),rate=dec(row,'exchangeRate','1'),dims={customerId:text(row,'customerId')||null};
  const items=await ctx.list('sales_order_items','salesOrderId',id,phase);
  if(dec(row,'deliveryVatAmount').gt(0)||items.some(item=>dec(item,'vatAmount').gt(0)))throw accountingError('Review sales tax recorded after the accounting start; this shop has no sales VAT','راجع ضريبة المبيعات المسجلة بعد بداية المحاسبة؛ هذا المحل لا يفرض ضريبة مبيعات');
  const delivery=dec(row,'deliveryFee'),deliveryUsd=dec(row,'baseDeliveryFee'),total=dec(row,'totalAmount'),totalUsd=dec(row,'baseTotalAmount');
  const result=[...line('CUSTOMER_RECEIVABLE','DEBIT',totalUsd,total,cur,rate,branch,'Sale recognized / إثبات البيع',dims),...line('SALES_REVENUE','CREDIT',totalUsd.minus(deliveryUsd),total.minus(delivery),cur,rate,branch,'Goods sold / مبيعات البضائع',dims),...line('SERVICE_REVENUE','CREDIT',deliveryUsd,delivery,cur,rate,branch,'Delivery service / خدمة التوصيل',dims)];
  const prior=await ctx.priorPosition('SALE',id);
  let held=prior?.filter(item=>item.accountKey==='CUSTOMER_ADVANCES'&&item.side==='DEBIT')??[];
  if(!prior?.some(item=>['SALES_REVENUE','SERVICE_REVENUE'].includes(item.accountKey??''))){
    const payments=(await ctx.list('payments','salesOrderId',id,phase)).filter(payment=>!payment.voidedAt);
    held=[];
    const before=await ctx.get('sales_orders',id,'before');
    for(const payment of payments){
      const vouchers=await ctx.list('treasury_vouchers','sourceId',text(payment,'id'),phase);
      const receipt=vouchers.find(voucher=>text(voucher,'type')==='RECEIPT'&&text(voucher,'status')!=='REVERSED');
      const position=receipt?await ctx.priorPosition('TREASURY_VOUCHER',text(receipt,'id')):null;
      if(position)held.push(...position.filter(item=>item.accountKey==='CUSTOMER_ADVANCES'&&item.side==='CREDIT').map(item=>({...item,side:'DEBIT' as const})));
      else if(before&&text(before,'fulfillmentStatus')==='DRAFT')held.push(...line('CUSTOMER_ADVANCES','DEBIT',dec(payment,'baseAmount'),dec(payment,'totalAmount'),currency(payment),dec(payment,'exchangeRate','1'),branch,'Draft deposit released / تطبيق عربون المسودة',dims));
    }
  }
  for(const amount of held){
    result.push({...amount,side:'DEBIT',description:'Draft deposit released / تطبيق عربون المسودة'});
    const native=amount.currency===cur?new D(amount.nativeAmount):cur==='USD'?new D(amount.amountUsd):new D(amount.amountUsd).mul(rate).toDecimalPlaces(0);
    result.push(...line('CUSTOMER_RECEIVABLE','CREDIT',nativeUsd(native,cur,rate),native,cur,rate,branch,'Deposit applied to sale / تطبيق العربون على البيع',dims));
  }
  return withSettlementFx(result,branch);
}

export async function advanceApplicationPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||row.voidedAt)return [];
  const advance=await ctx.get('customer_advances',text(row,'advanceId'),phase);
  if(!advance)throw accountingError('The saved advance is missing','السلفة المحفوظة مفقودة');
  const funding=text(advance,'paymentId')?await ctx.get('payments',text(advance,'paymentId'),phase):null;
  if(funding?.voidedAt)return [];
  const target=await obligationTarget(ctx,row,phase),branch=text(row,'branchId'),dims={customerId:text(row,'customerId')};
  const used=dec(row,'advanceAmount'),advanceCur=currency(advance),advanceRate=dec(advance,'exchangeRate','1'),amount=dec(row,'amount'),cur=currency(target),rate=dec(target,'exchangeRate','1');
  return withSettlementFx([...line('CUSTOMER_ADVANCES','DEBIT',nativeUsd(used,advanceCur,advanceRate),used,advanceCur,advanceRate,branch,'Advance released at original value / تطبيق السلفة بقيمتها الأصلية',dims),...line('CUSTOMER_RECEIVABLE','CREDIT',nativeUsd(amount,cur,rate),amount,cur,rate,branch,'Advance applied to obligation / تطبيق السلفة على الالتزام',dims)],branch);
}

export async function prepaidPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||text(row,'status')!=='DELIVERED')return [];
  const debt=await ctx.get('debts',text(row,'debtId'),phase);
  if(!debt)throw accountingError('The prepaid obligation is missing','التزام الشراء المسبق مفقود');
  const branch=text(debt,'branchId'),cur=currency(debt),rate=dec(debt,'exchangeRate','1'),amount=dec(debt,'originalAmount'),usd=dec(debt,'baseOriginalAmount'),dims={customerId:text(debt,'customerId')};
  const result=[...line('CUSTOMER_RECEIVABLE','DEBIT',usd,amount,cur,rate,branch,'Prepaid goods delivered / تسليم الشراء المسبق',dims),...line('SALES_REVENUE','CREDIT',usd,amount,cur,rate,branch,'Full prepaid price / كامل ثمن الشراء المسبق',dims)];
  const original=await ctx.list('payment_allocations','debtId',text(debt,'id'),phase);
  const moved=text(row,'remainderDebtId')&&text(row,'receiptsMovedAt')?(await ctx.list('payment_allocations','debtId',text(row,'remainderDebtId'),phase)).filter(allocation=>text(allocation,'createdAt')<=text(row,'receiptsMovedAt')):[];
  for(const allocation of [...original,...moved]){
    const payment=await ctx.get('payments',text(allocation,'paymentId'),phase);
    if(!payment||payment.voidedAt||allocation.voidedAt)continue;
    const paid=dec(allocation,'paymentAmount',text(allocation,'amount')),paidCur=currency(payment),paidRate=dec(payment,'exchangeRate','1'),applied=dec(allocation,'amount');
    result.push(...line('CUSTOMER_ADVANCES','DEBIT',nativeUsd(paid,paidCur,paidRate),paid,paidCur,paidRate,branch,'Held prepaid deposit released / تطبيق عربون الشراء المسبق',dims),...line('CUSTOMER_RECEIVABLE','CREDIT',nativeUsd(applied,cur,rate),applied,cur,rate,branch,'Prepaid deposit applied / تطبيق العربون',dims));
  }
  return withSettlementFx(result,branch);
}

export async function importPaymentPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row||row.voidedAt)return [];
  const branch=text(row,'branchId'),dims={customerId:text(row,'customerId')||null};
  const capital=line('OWNER_CAPITAL','DEBIT','0',dec(row,'totalAmount'),currency(row),dec(row,'exchangeRate','1'),branch,'Imported balance settlement / تسوية رصيد مستورد',dims);
  const lines=await paymentReceiptLines(ctx,row,{...row,amount:row.totalAmount,baseUsd:row.baseAmount},phase,capital);
  const credits=lines.slice(1).reduce((sum,item)=>sum.plus(new D(item.amountUsd).mul(item.side==='CREDIT'?1:-1)),new D(0));
  if(credits.lt(0))throw accountingError('Imported balance evidence needs review','تحتاج أدلة الرصيد المستورد إلى مراجعة');
  return [{...lines[0],amountUsd:credits.toFixed(2)},...lines.slice(1)];
}

export async function returnPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const id=text(row,'id'),branch=text(row,'branchId'),cur=currency(row),rate=dec(row,'exchangeRate','1'),dims={customerId:text(row,'customerId')||null};
  const refund=(await ctx.list('cash_refunds','salesReturnId',id,phase))[0];
  const originalVoucher=refund?(await ctx.list('treasury_vouchers','sourceId',text(refund,'id'),phase)).find(item=>text(item,'type')==='PAYMENT'):null;
  const reversal=(await ctx.list('sales_returns','reversesReturnId',id,phase))[0];
  if(reversal){
    // The engine reverses this source's original entry exactly. Only a changed
    // cash disposition remains as its replacement position.
    if(!refund)return [];
    if(!originalVoucher)throw accountingError('The original refund cash evidence is missing','أدلة دفع المرتجع الأصلية مفقودة');
    const amount=dec(originalVoucher,'amount'),usd=dec(originalVoucher,'baseUsd'),savedRate=dec(originalVoucher,'exchangeRate','1'),oldBox=text(originalVoucher,'fromBoxId');
    const credit=await cashLine(ctx,oldBox,'CREDIT',usd,amount,savedRate,phase,'COLLECT',dims);
    if(reversal.cashRefundRecovered){
      const recovery=(await ctx.list('treasury_vouchers','sourceId',text(reversal,'id'),phase)).find(item=>text(item,'sourceType')==='RETURN_REVERSAL'&&text(item,'type')==='RECEIPT');
      if(!recovery)throw accountingError('The refund recovery receipt is missing','سند استرداد مبلغ المرتجع مفقود');
      if(text(recovery,'toBoxId')===oldBox)return [];
      return [...await cashLine(ctx,text(recovery,'toBoxId'),'DEBIT',usd,amount,savedRate,phase,'COLLECT',dims),...credit];
    }
    return [...line('STAFF_RECEIVABLE','DEBIT',usd,amount,currency(refund),savedRate,branch,'Unrecovered cash refund / مبلغ مرتجع غير مسترد',{staffUserId:text(refund,'processedById')}),...credit];
  }
  if(dec(row,'vatAmount').gt(0)||dec(row,'deliveryVatAmount').gt(0))throw accountingError('Review the stored sales tax on this return','راجع ضريبة المبيعات المحفوظة في هذا المرتجع');
  const total=dec(row,'totalIncVat'),totalUsd=dec(row,'baseTotalIncVat'),delivery=dec(row,'deliveryFeeIncVat'),deliveryUsd=dec(row,'baseDeliveryFeeIncVat');
  const result=[...line('SALES_REVENUE','DEBIT',totalUsd.minus(deliveryUsd),total.minus(delivery),cur,rate,branch,'Goods returned / مرتجع بضائع',dims),...line('SERVICE_REVENUE','DEBIT',deliveryUsd,delivery,cur,rate,branch,'Delivery returned / رد خدمة توصيل',dims)];
  const allocations=await ctx.list('sales_return_receivable_allocations','salesReturnId',id,phase);
  for(const allocation of allocations){
    const target=await obligationTarget(ctx,allocation,phase),bookRate=dec(target,'exchangeRate','1');
    result.push(...line('CUSTOMER_RECEIVABLE','CREDIT',nativeUsd(dec(allocation,'amount'),currency(target),bookRate),dec(allocation,'amount'),currency(target),bookRate,branch,'Return applied to obligation / تطبيق المرتجع على الالتزام',dims));
  }
  if(!allocations.length&&dec(row,'receivableReliefAmount').gt(0))throw accountingError('Return receivable relief has no saved allocation','تخفيض الذمم بالمرتجع دون توزيع محفوظ');
  if(text(row,'refundMethod')==='STORE_CREDIT'){
    const credit=(await ctx.list('customer_credits','salesReturnId',id,phase))[0];
    if(!credit)throw accountingError('The saved store credit is missing','رصيد المرتجع المحفوظ مفقود');
    result.push(...line('STORE_CREDIT_LIABILITY','CREDIT',dec(credit,'baseAmount'),dec(credit,'issuedAmount'),currency(credit),dec(credit,'exchangeRate','1'),branch,'Store credit issued / إصدار رصيد مرتجع',dims));
  }else if(text(row,'refundMethod')==='CASH_OUT'){
    if(!refund||!originalVoucher)throw accountingError('The return refund source is incomplete','مصدر رد مبلغ المرتجع غير مكتمل');
    result.push(...await cashLine(ctx,text(originalVoucher,'fromBoxId'),'CREDIT',dec(originalVoucher,'baseUsd'),dec(originalVoucher,'amount'),dec(originalVoucher,'exchangeRate','1'),phase,'COLLECT',dims));
  }
  return withSettlementFx(result,branch);
}

export async function creditApplicationPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]>{
  if(!row)return [];
  const credit=await ctx.get('customer_credits',text(row,'customerCreditId'),phase);
  if(!credit)throw accountingError('The applied store credit is missing','رصيد المرتجع المستخدم مفقود');
  if(credit.cancelledAt)return [];
  const target=await obligationTarget(ctx,row,phase),sale=await ctx.get('sales_orders',text(row,'salesOrderId'),phase);
  if(!sale)throw accountingError('The credited sale is missing','البيع الذي استُخدم له الرصيد مفقود');
  const branch=text(sale,'branchId'),amount=dec(row,'amount'),cur=currency(credit),rate=dec(credit,'exchangeRate','1'),bookRate=dec(target,'exchangeRate','1'),dims={customerId:text(row,'customerId')};
  return withSettlementFx([...line('STORE_CREDIT_LIABILITY','DEBIT',nativeUsd(amount,cur,rate),amount,cur,rate,branch,'Store credit applied / تطبيق رصيد مرتجع',dims),...line('CUSTOMER_RECEIVABLE','CREDIT',nativeUsd(amount,currency(target),bookRate),amount,currency(target),bookRate,branch,'Store credit settlement / تسوية برصيد مرتجع',dims)],branch);
}
