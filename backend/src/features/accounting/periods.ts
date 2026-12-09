import type { Prisma } from '@prisma/client';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate } from '../financial/domain/business-date';
import { accountingError } from './money';

export async function lockAccountingSettings(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM accounting_settings WHERE id=1 FOR SHARE`;
  const settings=await tx.accountingSettings.findUnique({ where: { id:1 } });
  if (!settings) throw accountingError('Accounting settings are missing; ask an admin','إعدادات المحاسبة مفقودة؛ اطلب من المسؤول المساعدة');
  return settings;
}
async function lockedPeriod(tx: Prisma.TransactionClient, year: number, month: number) {
  await tx.$executeRaw`INSERT INTO accounting_periods (id,year,month) VALUES (gen_random_uuid(),${year},${month}) ON CONFLICT (year,month) DO NOTHING`;
  await tx.$queryRaw`SELECT id FROM accounting_periods WHERE year=${year} AND month=${month} FOR SHARE`;
  return tx.accountingPeriod.findUniqueOrThrow({ where: { year_month: { year,month } } });
}
/** A closed source month moves strictly forward, never into an earlier reopened month. */
export async function postingDate(tx: Prisma.TransactionClient, businessDate: string): Promise<Date> {
  const date=businessDateToPrisma(parseBusinessDate(businessDate));
  const settings=await lockAccountingSettings(tx);
  if (date < settings.startDate) throw accountingError('The entry is before the accounting start','القيد يسبق بداية المحاسبة');
  const year=date.getUTCFullYear(), month=date.getUTCMonth()+1;
  if ((await lockedPeriod(tx,year,month)).status==='OPEN') return date;
  let next=await tx.accountingPeriod.findFirst({ where: { status:'OPEN', OR:[{year:{gt:year}},{year,month:{gt:month}}] }, orderBy:[{year:'asc'},{month:'asc'}] });
  if (!next) {
    let candidate=new Date(Date.UTC(year,month,1));
    while (candidate.getUTCFullYear()<=9999) {
      const row=await lockedPeriod(tx,candidate.getUTCFullYear(),candidate.getUTCMonth()+1);
      if (row.status==='OPEN') {next=row;break;}
      candidate=new Date(Date.UTC(candidate.getUTCFullYear(),candidate.getUTCMonth()+1,1));
    }
  }
  if (!next) throw accountingError('No later accounting month is open','لا يوجد شهر محاسبي لاحق مفتوح');
  const result=await lockedPeriod(tx,next.year,next.month);
  if (result.status!=='OPEN') return postingDate(tx,prismaDateToBusinessDate(date));
  return new Date(Date.UTC(next.year,next.month-1,1));
}
