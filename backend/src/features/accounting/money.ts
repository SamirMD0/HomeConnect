import { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors';
import type { JournalLineInput } from './types';

export const AccountingDecimal = Prisma.Decimal.clone({ precision: 50, rounding: Prisma.Decimal.ROUND_HALF_UP });
const maximum = new AccountingDecimal('9999999999999999.99');
export function accountingError(message: string, messageAr: string, details?: unknown): AppError {
  return new AppError(`${message} / ${messageAr}`,409,'ACCOUNTING_POSTING_FAILED',details);
}
export function exactDecimal(input: string, scale: number): Prisma.Decimal {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input)) throw accountingError('Invalid accounting amount; ask an admin to review the source','مبلغ محاسبي غير صالح؛ اطلب من المسؤول مراجعة المصدر');
  const value = new AccountingDecimal(input);
  if (!value.isFinite() || value.abs().gt(maximum) || value.decimalPlaces() > scale) throw accountingError('Accounting precision is invalid','دقة المبلغ المحاسبي غير صالحة');
  return value;
}
export function validateJournalLine(line: JournalLineInput): void {
  const usd=exactDecimal(line.amountUsd,2), native=exactDecimal(line.nativeAmount,2), rate=exactDecimal(line.exchangeRate,6);
  if (!['DEBIT','CREDIT'].includes(line.side) || usd.lt(0) || native.lte(0) || rate.lte(0)
    || !['USD','LBP'].includes(line.currency) || (line.currency==='USD' && !rate.eq(1)) || (line.currency==='LBP' && !native.isInteger())
    || !line.branchId || !line.description.trim() || (!line.accountId && !line.accountKey)) {
    throw accountingError('Accounting lines need valid amounts, currency, branch and account','تحتاج القيود إلى مبالغ وعملة وفرع وحساب صالحين');
  }
}
export function balanceJournalLines<T extends JournalLineInput>(lines: readonly T[], allowRounding=true): Array<T | JournalLineInput> {
  let net=new AccountingDecimal(0);
  for (const line of lines) {
    validateJournalLine(line);
    net=net.plus(new AccountingDecimal(line.amountUsd).mul(line.side==='DEBIT'?1:-1));
  }
  if (net.eq(0)) return [...lines];
  if (!allowRounding || net.abs().gt('0.05')) throw accountingError('The accounting source does not balance (rounding limit USD 0.05); nothing was saved','المصدر المحاسبي غير متوازن (حد التقريب 0.05 دولار)؛ لم يتم الحفظ');
  const amount=net.abs().toFixed(2);
  return [...lines,{ accountKey: net.gt(0)?'ROUNDING_GAIN':'ROUNDING_LOSS', side: net.gt(0)?'CREDIT':'DEBIT', amountUsd: amount, nativeAmount: amount,
    currency: 'USD', exchangeRate: '1', branchId: lines[0].branchId, description: 'rounding / تقريب' }];
}
export function cumulativeInventoryCents(exactUsd: string, postedUsd: string, delta: string) {
  const next=exactDecimal(exactUsd,6).plus(exactDecimal(delta,6));
  if (next.lt(0)) throw accountingError('Inventory accounting value cannot be negative','لا يمكن أن تكون القيمة المحاسبية للمخزون سالبة');
  const rounded=next.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
  return { exactUsd: next.toFixed(6), postedUsd: rounded.toFixed(2), deltaUsd: rounded.minus(exactDecimal(postedUsd,2)).toFixed(2) };
}
