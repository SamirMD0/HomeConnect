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
 *
 * The first count is the starting line: days before the opening count's business
 * date are already inside that count, so they are never listed, never block a later
 * close and can never be closed. A box that still needs its first count lists no days.
 *
 * A day that ended below zero (a payout dated before the money that covered it) has no
 * cash to count. It is not a row of its own: it is closed together with the next day
 * that ended at zero or more (`belowZeroDays`), so no money is made up to fill it.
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
  /** Earlier days that ended below zero and are closed together with this one. */
  belowZeroDays: string[];
}
export interface UncountedBox { boxId: string; boxName: string; boxKind: string; currency: string; branchId: string; branchName: string; ownerName: string | null }

type CountState = { kind: string; openedAt: Date | null; balance: Prisma.Decimal };
type Box = CountState & { id: string; name: string; currency: string; branchId: string; isActive: boolean; allowNegative: boolean; closedThrough: Date | null;
  branch?: { name: string } | null; ownerUser?: { fullName: string } | null };

/**
 * Branch cash and bank boxes need an opening count. Custody boxes are counted from
 * creation, except an old one still below zero, which needs its correcting count.
 */
export const needsFirstCount = (box: CountState) => !box.openedAt && box.kind !== 'CHEQUE_WALLET' && (box.kind !== 'CUSTODY' || box.balance.lt(0));
export const mayEndBelowZero = (box: { kind: string; allowNegative: boolean }) => box.kind === 'BANK' && box.allowNegative;

/** Business date of each box's opening count; a box without one has no starting line. */
export async function openingDates(tx: TreasuryTx, boxIds: string[]): Promise<Map<string, Date>> {
  const rows = await tx.treasuryVoucher.findMany({ where: { sourceType: 'BOX_OPENING', sourceId: { in: boxIds } }, select: { sourceId: true, businessDate: true } });
  return new Map(rows.map((row) => [row.sourceId, row.businessDate]));
}

/** Boxes where money moved on a past day but nobody has done the first count. */
export async function uncountedBoxes(tx: TreasuryTx, boxes: Box[], today = todayInBusinessTimezone()): Promise<UncountedBox[]> {
  const waiting = boxes.filter((box) => box.isActive && needsFirstCount(box));
  if (!waiting.length) return [];
  const moved = await tx.treasuryEntry.groupBy({ by: ['boxId'], where: { boxId: { in: waiting.map((box) => box.id) }, businessDate: { lt: businessDateToPrisma(today) } } });
  const ids = new Set(moved.map((row) => row.boxId));
  return waiting.filter((box) => ids.has(box.id)).map((box) => ({ boxId: box.id, boxName: box.name, boxKind: box.kind, currency: box.currency,
    branchId: box.branchId, branchName: box.branch?.name ?? '', ownerName: box.ownerUser?.fullName ?? null }))
    .sort((a, b) => a.branchName.localeCompare(b.branchName) || a.boxName.localeCompare(b.boxName));
}

export async function unclosedDays(tx: TreasuryTx, boxes: Box[], today = todayInBusinessTimezone()): Promise<UnclosedDay[]> {
  const active = boxes.filter((box) => box.isActive && box.kind !== 'CHEQUE_WALLET' && !needsFirstCount(box));
  if (!active.length) return [];
  const todayDate = businessDateToPrisma(today);
  const [days, ins, starts] = await Promise.all([
    tx.treasuryEntry.groupBy({ by: ['boxId', 'businessDate'], where: { boxId: { in: active.map((box) => box.id) }, businessDate: { lt: todayDate } },
      _sum: { amount: true }, _count: { _all: true }, orderBy: [{ boxId: 'asc' }, { businessDate: 'asc' }] }),
    tx.treasuryEntry.groupBy({ by: ['boxId', 'businessDate'], where: { boxId: { in: active.map((box) => box.id) }, businessDate: { lt: todayDate }, amount: { gt: 0 } },
      _sum: { amount: true } }),
    openingDates(tx, active.map((box) => box.id)),
  ]);
  const inOf = new Map(ins.map((row) => [`${row.boxId}|${row.businessDate.toISOString()}`, row._sum.amount ?? new Prisma.Decimal(0)]));
  const byId = new Map(active.map((box) => [box.id, box]));
  const rows: UnclosedDay[] = [];
  const running = new Map<string, Prisma.Decimal>();
  const firstSeen = new Set<string>();
  /** Days below zero waiting for the next day that ends at zero or more. */
  const below = new Map<string, { opening: Prisma.Decimal; moneyIn: Prisma.Decimal; movements: number; days: string[] }>();
  for (const day of days) {
    const box = byId.get(day.boxId)!;
    const opening = running.get(box.id) ?? new Prisma.Decimal(0);
    const net = day._sum.amount ?? new Prisma.Decimal(0);
    const closing = opening.plus(net);
    running.set(box.id, closing);
    if (box.closedThrough && day.businessDate <= box.closedThrough) continue;
    const start = starts.get(box.id);
    if (start && day.businessDate < start) continue;
    const dayIn = inOf.get(`${day.boxId}|${day.businessDate.toISOString()}`) ?? new Prisma.Decimal(0);
    const date = prismaDateToBusinessDate(day.businessDate);
    const carried = below.get(box.id) ?? { opening, moneyIn: new Prisma.Decimal(0), movements: 0, days: [] };
    const moneyIn = carried.moneyIn.plus(dayIn), movements = carried.movements + day._count._all;
    if (closing.lt(0) && !mayEndBelowZero(box)) {
      below.set(box.id, { opening: carried.opening, moneyIn, movements, days: [...carried.days, date] });
      continue;
    }
    below.delete(box.id);
    const first = !firstSeen.has(box.id);
    firstSeen.add(box.id);
    rows.push({
      boxId: box.id, boxName: box.name, boxKind: box.kind, currency: box.currency, branchId: box.branchId,
      branchName: box.branch?.name ?? '', ownerName: box.ownerUser?.fullName ?? null,
      businessDate: date,
      openingBalance: carried.opening.toFixed(2), moneyIn: moneyIn.toFixed(2), moneyOut: carried.opening.plus(moneyIn).minus(closing).toFixed(2),
      expectedBalance: closing.toFixed(2), movements, closableNow: first, belowZeroDays: carried.days,
    });
  }
  return rows.sort((a, b) => a.branchName.localeCompare(b.branchName) || a.boxName.localeCompare(b.boxName) || a.businessDate.localeCompare(b.businessDate));
}

/** The oldest listed day of one box before `date`, if any: the same rule as the list, so nothing hidden can block a close. */
export async function earlierUnclosedDay(tx: TreasuryTx, box: Box, date: string) {
  return (await unclosedDays(tx, [box], date))[0]?.businessDate ?? null;
}
