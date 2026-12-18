import { Prisma } from '@prisma/client';
import { businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import type { TreasuryTx } from './treasury-policy';

/**
 * Unclosed past days, the way the owner reads them: a day is unclosed when money
 * moved in an active box that day, the day is over, and nobody has closed the box
 * for it yet. Closing a day means counting the box and confirming what is there
 * matches what the app expects ("expected at end of day"); from then on that day
 * is locked, so a late correction goes on a later day instead.
 *
 * Days are closed oldest first, one box at a time: the first unclosed day of a box
 * is the one that can be closed now (`closableNow`).
 */
export interface UnclosedDay {
  boxId: string; boxName: string; boxKind: string; currency: string; branchId: string; branchName: string;
  ownerName: string | null; businessDate: string;
  /** In the box when the day started. */
  openingBalance: string;
  /** Money that came in and went out that day (both positive). */
  moneyIn: string; moneyOut: string;
  /** What should be in the box at the end of that day: opening + in - out. */
  expectedBalance: string;
  movements: number;
  /** The oldest unclosed day of its box: the one to close next. */
  closableNow: boolean;
}

type Box = { id: string; name: string; kind: string; currency: string; branchId: string; isActive: boolean; closedThrough: Date | null;
  branch?: { name: string } | null; ownerUser?: { fullName: string } | null };

export async function unclosedDays(tx: TreasuryTx, boxes: Box[], today = todayInBusinessTimezone()): Promise<UnclosedDay[]> {
  const active = boxes.filter((box) => box.isActive && box.kind !== 'CHEQUE_WALLET');
  if (!active.length) return [];
  const todayDate = businessDateToPrisma(today);
  const [days, ins] = await Promise.all([
    tx.treasuryEntry.groupBy({ by: ['boxId', 'businessDate'], where: { boxId: { in: active.map((box) => box.id) }, businessDate: { lt: todayDate } },
      _sum: { amount: true }, _count: { _all: true }, orderBy: [{ boxId: 'asc' }, { businessDate: 'asc' }] }),
    tx.treasuryEntry.groupBy({ by: ['boxId', 'businessDate'], where: { boxId: { in: active.map((box) => box.id) }, businessDate: { lt: todayDate }, amount: { gt: 0 } },
      _sum: { amount: true } }),
  ]);
  const inOf = new Map(ins.map((row) => [`${row.boxId}|${row.businessDate.toISOString()}`, row._sum.amount ?? new Prisma.Decimal(0)]));
  const byId = new Map(active.map((box) => [box.id, box]));
  const rows: UnclosedDay[] = [];
  const running = new Map<string, Prisma.Decimal>();
  const firstSeen = new Set<string>();
  for (const day of days) {
    const box = byId.get(day.boxId)!;
    const opening = running.get(box.id) ?? new Prisma.Decimal(0);
    const net = day._sum.amount ?? new Prisma.Decimal(0);
    const closing = opening.plus(net);
    running.set(box.id, closing);
    if (box.closedThrough && day.businessDate <= box.closedThrough) continue;
    const moneyIn = inOf.get(`${day.boxId}|${day.businessDate.toISOString()}`) ?? new Prisma.Decimal(0);
    const first = !firstSeen.has(box.id);
    firstSeen.add(box.id);
    rows.push({
      boxId: box.id, boxName: box.name, boxKind: box.kind, currency: box.currency, branchId: box.branchId,
      branchName: box.branch?.name ?? '', ownerName: box.ownerUser?.fullName ?? null,
      businessDate: prismaDateToBusinessDate(day.businessDate),
      openingBalance: opening.toFixed(2), moneyIn: moneyIn.toFixed(2), moneyOut: moneyIn.minus(net).toFixed(2),
      expectedBalance: closing.toFixed(2), movements: day._count._all, closableNow: first,
    });
  }
  return rows.sort((a, b) => a.branchName.localeCompare(b.branchName) || a.boxName.localeCompare(b.boxName) || a.businessDate.localeCompare(b.businessDate));
}

/** The oldest unclosed day of one box before `date`, if any (money moved, not closed). */
export async function earlierUnclosedDay(tx: TreasuryTx, box: { id: string; closedThrough: Date | null }, date: string) {
  const row = await tx.treasuryEntry.findFirst({
    where: { boxId: box.id, businessDate: { lt: businessDateToPrisma(date), ...(box.closedThrough ? { gt: box.closedThrough } : {}) } },
    orderBy: { businessDate: 'asc' }, select: { businessDate: true },
  });
  return row ? prismaDateToBusinessDate(row.businessDate) : null;
}
