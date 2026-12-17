import { Currency, Prisma } from '@prisma/client';
import { ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { businessDateStartInstant, businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../../financial/domain/business-date';

type Tx = Prisma.TransactionClient;
const USD_LBP = { fromCurrency: Currency.USD, toCurrency: Currency.LBP } as const;
const NEWEST = [{ effectiveFrom: 'desc' as const }, { createdAt: 'desc' as const }];

/**
 * M10 New sale: one rate rule for the screens (PC page, phone) and checkout.
 * - Today's sale: the latest USD to LBP rate in force now.
 * - A past day's sale: the latest rate in force by the end of that day.
 * Rates carry a full timestamp, so an admin can change the rate mid-day.
 */
export function rateMoment(orderDate: string, now = new Date()): Date {
  if (orderDate >= todayInBusinessTimezone(undefined, now)) return now;
  return new Date(businessDateStartInstant(nextDay(orderDate)).getTime() - 1);
}

/** The rate for a sale on this order date, or null when none is set yet. */
export async function saleDayRate(orderDate: string, tx: Tx | typeof prisma = prisma, now = new Date()) {
  const record = await tx.exchangeRate.findFirst({ where: { ...USD_LBP, effectiveFrom: { lte: rateMoment(orderDate, now) } }, orderBy: NEWEST,
    select: { rate: true, effectiveFrom: true } });
  return record;
}

/** Every rate in force at some moment of the order date (up to now for today). */
export async function ratesOnDay(orderDate: string, tx: Tx | typeof prisma = prisma, now = new Date()): Promise<Prisma.Decimal[]> {
  const start = new Date(Math.min(businessDateStartInstant(orderDate).getTime(), businessDateToPrisma(orderDate).getTime()));
  const end = rateMoment(orderDate, now);
  const [opening, during] = await Promise.all([
    tx.exchangeRate.findFirst({ where: { ...USD_LBP, effectiveFrom: { lte: start } }, orderBy: NEWEST, select: { rate: true } }),
    tx.exchangeRate.findMany({ where: { ...USD_LBP, effectiveFrom: { gt: start, lte: end } }, select: { rate: true } }),
  ]);
  return [...(opening ? [opening.rate] : []), ...during.map((row) => row.rate)];
}

/**
 * The rate that converts split payments in another currency. The screen sends
 * the rate it showed (`paymentRate`): a phone sale may wait in the outbox past
 * a rate change, and the customer has already paid what the screen asked. The
 * PC takes it only if it was really in force on the order date.
 */
export async function conversionRate(orderDate: string, clientRate: string | undefined, tx: Tx | typeof prisma = prisma, now = new Date()): Promise<string | null> {
  if (clientRate) {
    const wanted = new Prisma.Decimal(clientRate);
    if ((await ratesOnDay(orderDate, tx, now)).some((rate) => rate.equals(wanted))) return wanted.toFixed(6);
    throw new ValidationError(`The rate on the screen (1 USD = ${wanted.toFixed(0)} LBP) was not in force on ${orderDate}. Check the payments at today's rate and save again. / سعر الصرف على الشاشة لم يكن ساريًا في ${orderDate}. راجع الدفعات بسعر اليوم واحفظ مجددًا.`);
  }
  return (await saleDayRate(orderDate, tx, now))?.rate.toFixed(6) ?? null;
}

function nextDay(date: string) {
  const day = businessDateToPrisma(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return prismaDateToBusinessDate(day);
}
