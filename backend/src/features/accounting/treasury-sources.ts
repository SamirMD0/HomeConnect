import type { JournalLineInput } from './types';
import { accountingLine as line, cashLine, currency, decimal as dec, nativeUsd, SourceContext, text, type Phase, type StoredRow } from './source-context';
import { AccountingDecimal as D, accountingError } from './money';

export async function paymentReceiptLines(ctx:SourceContext,payment:StoredRow,voucher:StoredRow,phase:Phase,receiptLeg?:JournalLineInput[]):Promise<JournalLineInput[]> {
  const branch=text(payment,'branchId'), cur=currency(payment), rate=dec(payment,'exchangeRate','1');
  const cheque=(await ctx.list('cheques','paymentId',text(payment,'id'),phase))[0];
  const dimensions={customerId:text(payment,'customerId')||null,chequeId:cheque?text(cheque,'id'):null};
  const result=receiptLeg??await cashLine(ctx,text(voucher,'toBoxId'),'DEBIT',dec(voucher,'baseUsd'),dec(voucher,'amount'),dec(voucher,'exchangeRate','1'),phase,'COLLECT',dimensions);
  if(text(payment,'salesOrderId')){
    const sale=await ctx.get('sales_orders',text(payment,'salesOrderId'),phase);
    const key=sale&&text(sale,'fulfillmentStatus')!=='DRAFT'?'CUSTOMER_RECEIVABLE':'CUSTOMER_ADVANCES';
    if(!sale||currency(sale)===cur||key!=='CUSTOMER_RECEIVABLE')return [...result,...line(key,'CREDIT',dec(voucher,'baseUsd'),dec(payment,'totalAmount'),cur,rate,branch,'Counter receipt / قبض بيع مباشر',dimensions)];
    // A draft sale's receipt stays an advance in the money received (salePosition converts it on release).
    // A split payment in the other currency (M10 New sale) settles the sale in the sale's own currency and rate:
    // the amount it counted for at checkout, else its USD value at the sale's rate. Any difference is exchange.
    const saleCur=currency(sale),saleRate=dec(sale,'exchangeRate','1');
    const native=countedInSale(payment,saleCur)??(saleCur==='USD'?dec(voucher,'baseUsd'):dec(voucher,'baseUsd').mul(saleRate).toDecimalPlaces(0));
    result.push(...line(key,'CREDIT',nativeUsd(native,saleCur,saleRate),native,saleCur,saleRate,branch,'Counter receipt / قبض بيع مباشر',dimensions));
    return receiptLeg?result:settlementFx(result,branch);
  }
  const allocations=(await ctx.list('payment_allocations','paymentId',text(payment,'id'),phase)).filter(row=>!row.voidedAt);
  let allocated=new D(0);
  for(const allocation of allocations){
    let target:StoredRow|null;
    if(text(allocation,'debtId'))target=await ctx.get('debts',text(allocation,'debtId'),phase);
    else {const installment=await ctx.get('installments',text(allocation,'installmentId'),phase);target=installment?await ctx.get('installment_plans',text(installment,'installmentPlanId'),phase):null;}
    if(!target)throw accountingError('A payment allocation source is missing','مصدر توزيع الدفعة مفقود');
    const paid=dec(allocation,'paymentAmount',text(allocation,'amount'));
    allocated=allocated.plus(paid);
    const deposit=text(target,'kind')==='PREPAID_PURCHASE';
    const targetCur=currency(target), targetRate=dec(target,'exchangeRate','1');
    const relief=deposit?nativeUsd(paid,cur,rate):allocation.fxDifferenceUsd!=null?nativeUsd(paid,cur,rate).minus(dec(allocation,'fxDifferenceUsd')):nativeUsd(dec(allocation,'amount'),targetCur,targetRate);
    result.push(...line(deposit?'CUSTOMER_ADVANCES':'CUSTOMER_RECEIVABLE','CREDIT',relief,deposit?paid:dec(allocation,'amount'),deposit?cur:targetCur,deposit?rate:targetRate,branch,'Customer settlement / تسديد عميل',dimensions));
  }
  const held=dec(payment,'totalAmount').minus(allocated);
  if(held.lt(0))throw accountingError('Payment allocations exceed their stored receipt','توزيعات الدفعة تتجاوز قيمة القبض المحفوظة');
  result.push(...line('CUSTOMER_ADVANCES','CREDIT',nativeUsd(held,cur,rate),held,cur,rate,branch,'Advance held / سلفة محتفظ بها',dimensions));
  return receiptLeg?result:settlementFx(result,branch);
}

/** The sale-currency amount a New sale split payment counted for, kept on the payment at checkout. */
function countedInSale(payment:StoredRow,saleCur:'USD'|'LBP'){
  const snapshot=payment.sourceSnapshot;
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return null;
  const stored=snapshot as Record<string,unknown>;
  return stored.saleCurrency===saleCur&&typeof stored.saleAmount==='string'&&/^\d+(?:\.\d+)?$/.test(stored.saleAmount)?new D(stored.saleAmount):null;
}

function settlementFx(lines:JournalLineInput[],branch:string):JournalLineInput[]{
  const net=lines.reduce((sum,item)=>sum.plus(new D(item.amountUsd).mul(item.side==='DEBIT'?1:-1)),new D(0));
  if(!net.eq(0))lines.push(...line(net.gt(0)?'FX_GAIN':'FX_LOSS',net.gt(0)?'CREDIT':'DEBIT',net.abs(),net.abs(),'USD','1',branch,'Exchange difference / فرق صرف'));
  return lines;
}
async function shortageValue(ctx:SourceContext,shortage:StoredRow,phase:Phase){
  if(text(shortage,'source')==='DAILY_CLOSE'){
    const close=await ctx.get('treasury_daily_closes',text(shortage,'sourceId'),phase);
    const voucher=close&&text(close,'adjustmentVoucherId')?await ctx.get('treasury_vouchers',text(close,'adjustmentVoucherId'),phase):null;
    if(voucher)return {usd:dec(voucher,'baseUsd'),rate:dec(voucher,'exchangeRate','1')};
  }
  const reversal=await ctx.get('sales_returns',text(shortage,'sourceId'),phase);
  const original=reversal&&text(reversal,'reversesReturnId')?await ctx.get('sales_returns',text(reversal,'reversesReturnId'),phase):null;
  if(original)return {usd:dec(original,'baseRefundableAmount').abs(),rate:dec(original,'exchangeRate','1')};
  throw accountingError('The original shortage value is missing','قيمة العجز الأصلية مفقودة');
}

export async function voucherPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]> {
  if(!row||['PENDING','REJECTED'].includes(text(row,'status')))return [];
  const amount=dec(row,'amount'), usd=dec(row,'baseUsd'), rate=dec(row,'exchangeRate','1'), branch=text(row,'branchId'), cur=currency(row), type=text(row,'type'), source=text(row,'sourceType'), sourceId=text(row,'sourceId');
  if(amount.eq(0))return [];
  if(text(row,'status')==='REVERSED')return [];
  if(type==='REVERSAL'){
    const originalId=text(row,'reversesVoucherId');
    const original=await ctx.get('treasury_vouchers',originalId,'before')??await ctx.get('treasury_vouchers',originalId,'after');
    const originalLines=await ctx.priorPosition('TREASURY_VOUCHER',originalId)??await voucherPosition(ctx,original?{...original,status:'POSTED'}:null,'before');
    const reversed:JournalLineInput[]=[];
    for(const item of originalLines){
      const side=item.side==='DEBIT'?'CREDIT':'DEBIT';
      const boxId=text(row,'fromBoxId')||text(row,'toBoxId');
      if(item.cashBoxId&&item.cashBoxId!==boxId)reversed.push(item,...await cashLine(ctx,boxId,side,usd,amount,rate,phase,'COLLECT',{customerId:item.customerId,supplierId:item.supplierId,staffUserId:item.staffUserId,chequeId:item.chequeId}));
    }
    return reversed;
  }
  if(type==='TRANSFER'){
    const cheque=source==='CHEQUE_DEPOSIT'?await ctx.get('cheques',sourceId,phase):null;
    return [...await cashLine(ctx,text(row,'toBoxId'),'DEBIT',usd,amount,rate,phase,'COLLECT',{chequeId:cheque?sourceId:null}),
      ...await cashLine(ctx,text(row,'fromBoxId'),'CREDIT',usd,amount,rate,phase,source==='CHEQUE_DEPOSIT'?'CLEARING':'COLLECT',{chequeId:cheque?sourceId:null})];
  }
  if(source==='CUSTOMER_PAYMENT'){
    const sourcePhase=text(row,'status')==='REVERSED'?'before':phase;
    const payment=await ctx.get('payments',sourceId,sourcePhase)??await ctx.get('payments',sourceId,phase);
    if(!payment)throw accountingError('The stored customer receipt is missing','دفعة العميل المحفوظة مفقودة');
    return paymentReceiptLines(ctx,payment,row,sourcePhase);
  }
  if(source==='SUPPLIER_PAYMENT'||source==='CHEQUE_OUT'){
    const cheque=source==='CHEQUE_OUT'?await ctx.get('cheques',sourceId,phase):null;
    const payment=await ctx.get('supplier_transactions',cheque?text(cheque,'supplierTransactionId'):sourceId,text(row,'status')==='REVERSED'?'before':phase);
    if(!payment)throw accountingError('The stored supplier payment is missing','دفعة المورد المحفوظة مفقودة');
    const book=dec(payment,'baseAmount').minus(dec(payment,'fxDifferenceUsd'));
    const bookRate=currency(payment)==='USD'?new D(1):dec(payment,'fxOpeningRate',text(payment,'exchangeRate','1'));
    return settlementFx([...line('SUPPLIER_PAYABLE','DEBIT',book,amount,cur,bookRate,branch,'Supplier settlement / تسديد مورد',{supplierId:text(payment,'supplierId'),chequeId:cheque?sourceId:null}),
      ...await cashLine(ctx,text(row,'fromBoxId'),'CREDIT',usd,amount,rate,phase,'COLLECT',{supplierId:text(payment,'supplierId'),chequeId:cheque?sourceId:null})],branch);
  }
  if(source==='SHORTAGE_SETTLEMENT'){
    const shortage=await ctx.get('staff_shortages',sourceId,phase);if(!shortage)throw accountingError('The shortage source is missing','مصدر العجز مفقود');
    const book=await shortageValue(ctx,shortage,phase);
    return settlementFx([...await cashLine(ctx,text(row,'toBoxId'),'DEBIT',usd,amount,rate,phase),...line('STAFF_RECEIVABLE','CREDIT',book.usd,amount,cur,book.rate,branch,'Staff repayment / تسديد عجز موظف',{staffUserId:text(shortage,'userId')})],branch);
  }
  if(source==='CUSTOMER_ADVANCE_REFUND'){
    const refund=await ctx.get('customer_advance_refunds',sourceId,phase);
    const advance=refund?await ctx.get('customer_advances',text(refund,'advanceId'),phase):null;
    if(!advance)throw accountingError('The refunded advance is missing','السلفة المستردة مفقودة');
    const bookRate=dec(advance,'exchangeRate','1'),dims={customerId:text(advance,'customerId')};
    return settlementFx([...line('CUSTOMER_ADVANCES','DEBIT',nativeUsd(amount,currency(advance),bookRate),amount,currency(advance),bookRate,branch,'Advance refunded / رد سلفة العميل',dims),...await cashLine(ctx,text(row,'fromBoxId'),'CREDIT',usd,amount,rate,phase,'COLLECT',dims)],branch);
  }
  if(source==='CUSTOMER_REFUND'||source==='RETURN_REVERSAL'){
    const refund=source==='CUSTOMER_REFUND'?await ctx.get('cash_refunds',sourceId,phase):null;
    // Cash refunds are handled by the customer adapter once its complete return exists.
    void refund;
    throw accountingError('Return accounting needs the complete stored return','تحتاج محاسبة المرتجع إلى مستند المرتجع الكامل');
  }
  let contra:string;
  let dimensions:Partial<JournalLineInput>={};
  if(source==='BOX_OPENING'||source==='BOX_ADJUSTMENT')contra=text(row,'toBoxId')?'CASH_OVERAGE':'CASH_SHORTAGE';
  else if(source==='BOX_DAILY_CLOSE'){
    if(text(row,'toBoxId'))contra='CASH_OVERAGE';
    else {contra='STAFF_RECEIVABLE';const shortage=(await ctx.list('staff_shortages','sourceId',sourceId,phase)).find(item=>text(item,'source')==='DAILY_CLOSE');if(!shortage)throw accountingError('Daily-close shortage evidence is missing','تفاصيل عجز إقفال الصندوق مفقودة');dimensions={staffUserId:text(shortage,'userId')};}
  } else throw accountingError('This money source needs an accounting mapping','يحتاج مصدر المال هذا إلى تعيين محاسبي');
  const incoming=Boolean(text(row,'toBoxId'));
  return [...await cashLine(ctx,text(row,incoming?'toBoxId':'fromBoxId'),incoming?'DEBIT':'CREDIT',usd,amount,rate,phase),...line(contra,incoming?'CREDIT':'DEBIT',usd,amount,cur,rate,branch,'Box count difference / فرق عد الصندوق',dimensions)];
}

export async function expensePosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]> {
  if(!row||row.reversedAt)return [];
  const category=await ctx.get('expense_categories',text(row,'categoryId'),phase);
  const vouchers=await ctx.list('treasury_vouchers','sourceId',text(row,'id'),phase);
  const voucher=vouchers.find(item=>text(item,'sourceType')==='EXPENSE'&&text(item,'type')!=='REVERSAL');
  if(!voucher||!category)throw accountingError('The expense accounting source is incomplete','المصدر المحاسبي للمصروف غير مكتمل');
  const amount=dec(row,'amount'),usd=dec(row,'baseUsd'),rate=dec(row,'exchangeRate','1'),kind=text(row,'categoryKind'),branch=text(row,'branchId'),capital=kind==='CAPITAL_IN';
  const account=kind==='CAPITAL_IN'?'OWNER_CAPITAL':kind==='OWNER_WITHDRAWAL'?'OWNER_CURRENT':'OTHER_EXPENSES';
  const categoryAccount=kind==='EXPENSE'&&text(category,'seedKey')!=='bank_fees'?text(category,'ledgerAccountId'):'';
  const counter=line(text(category,'seedKey')==='bank_fees'?'BANK_FEES':account,capital?'CREDIT':'DEBIT',usd,amount,currency(row),rate,branch,kind==='EXPENSE'?'Expense / مصروف':capital?'Owner capital / رأس مال المالك':'Owner withdrawal / سحوبات المالك',categoryAccount?{accountId:categoryAccount}:{});
  const cash=await cashLine(ctx,text(voucher,capital?'toBoxId':'fromBoxId'),capital?'DEBIT':'CREDIT',usd,amount,rate,phase);
  return capital?[...cash,...counter]:[...counter,...cash];
}
export async function exchangePosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]> {
  if(!row||row.reversedAt)return [];
  const fromCur=currency(row,'fromCurrency'),toCur=currency(row,'toCurrency'),official=dec(row,'officialRate');
  const fromRate=fromCur==='USD'?new D(1):official,toRate=toCur==='USD'?new D(1):official;
  const result=[...await cashLine(ctx,text(row,'toBoxId'),'DEBIT',nativeUsd(dec(row,'toAmount'),toCur,toRate),dec(row,'toAmount'),toRate,phase),...await cashLine(ctx,text(row,'fromBoxId'),'CREDIT',nativeUsd(dec(row,'fromAmount'),fromCur,fromRate),dec(row,'fromAmount'),fromRate,phase)];
  const gain=dec(row,'gainUsd');
  if(!gain.eq(0))result.push(...line(gain.gt(0)?'FX_GAIN':'FX_LOSS',gain.gt(0)?'CREDIT':'DEBIT',gain.abs(),gain.abs(),'USD','1',text(row,'branchId'),'Currency exchange / صرف عملة'));
  return result;
}
export async function chequeHoldingPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]> {
  if(!row||text(row,'direction')!=='IN'||!['DEPOSITED','CLEARED'].includes(text(row,'status')))return [];
  const payment=await ctx.get('payments',text(row,'paymentId'),phase);if(!payment)throw accountingError('Cheque receipt is missing','قبض الشيك مفقود');
  const amount=dec(row,'amount'),rate=dec(payment,'exchangeRate','1'),usd=nativeUsd(amount,currency(row),rate),wallet=text(row,'walletBoxId');
  return [...await cashLine(ctx,wallet,'DEBIT',usd,amount,rate,phase,'CLEARING',{chequeId:text(row,'id'),customerId:text(row,'customerId')||null}),...await cashLine(ctx,wallet,'CREDIT',usd,amount,rate,phase,'COLLECT',{chequeId:text(row,'id'),customerId:text(row,'customerId')||null})];
}
export async function shortageWriteOffPosition(ctx:SourceContext,row:StoredRow|null,phase:Phase):Promise<JournalLineInput[]> {
  if(!row)return [];
  const shortage=await ctx.get('staff_shortages',text(row,'shortageId'),phase);if(!shortage)throw accountingError('The original shortage is missing','العجز الأصلي مفقود');
  const book=await shortageValue(ctx,shortage,phase),amount=dec(shortage,'amount'),cur=currency(shortage),branch=text(shortage,'branchId');
  return [...line('STAFF_SHORTAGE_EXPENSE','DEBIT',book.usd,amount,cur,book.rate,branch,'Staff shortage written off / شطب عجز موظف'),...line('STAFF_RECEIVABLE','CREDIT',book.usd,amount,cur,book.rate,branch,'Staff shortage written off / شطب عجز موظف',{staffUserId:text(shortage,'userId')})];
}
