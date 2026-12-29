import type { Prisma } from '@prisma/client';
import { businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { accountingError } from './money';
import { completeness } from './opening.service';
import { NotFoundError } from '../../lib/errors';

type Tx = Prisma.TransactionClient;
const pad = (value: number) => String(value).padStart(2, '0');
const monthStart = (year: number, month: number) => `${year}-${pad(month)}-01`;
function monthEnd(year: number, month: number) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(last)}`;
}
function checkMonth(year: number, month: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || year < 2000 || year > 9999 || month < 1 || month > 12) throw accountingError('Choose a valid month', 'اختر شهرًا صالحًا');
}

async function lockedPeriodForUpdate(tx: Tx, year: number, month: number) {
  await tx.$executeRaw`INSERT INTO accounting_periods (id,year,month) VALUES (gen_random_uuid(),${year},${month}) ON CONFLICT (year,month) DO NOTHING`;
  await tx.$queryRaw`SELECT id FROM accounting_periods WHERE year=${year} AND month=${month} FOR UPDATE`;
  return tx.accountingPeriod.findUniqueOrThrow({ where: { year_month: { year, month } } });
}

/** Months from the accounting start to the current month, with their close history. */
export async function listPeriods(tx: Tx) {
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  const start = prismaDateToBusinessDate(settings.startDate), today = todayInBusinessTimezone();
  const stored = await tx.accountingPeriod.findMany({ include: { events: { orderBy: { createdAt: 'asc' } } } });
  const byKey = new Map(stored.map(row => [`${row.year}-${row.month}`, row]));
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(stored.flatMap(row => [row.closedById, ...row.events.map(event => event.userId)]).filter((id): id is string => Boolean(id)))] } }, select: { id: true, fullName: true } })).map(user => [user.id, user.fullName]));
  const rows = [];
  let year = Number(start.slice(0, 4)), month = Number(start.slice(5, 7));
  const lastYear = Number(today.slice(0, 4)), lastMonth = Number(today.slice(5, 7));
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    const row = byKey.get(`${year}-${month}`);
    rows.push({ year, month, from: monthStart(year, month), to: monthEnd(year, month), status: (row?.status ?? 'OPEN') as 'OPEN' | 'CLOSED',
      closedAt: row?.closedAt?.toISOString() ?? null, closedBy: row?.closedById ? users.get(row.closedById) ?? null : null,
      history: (row?.events ?? []).map(event => ({ action: event.action, reason: event.reason, by: users.get(event.userId) ?? null, at: event.createdAt.toISOString() })) });
    month++; if (month > 12) { month = 1; year++; }
  }
  return { startDate: start, openingPosted: Boolean(settings.openingEntryId), periods: rows.reverse() };
}

/** One month and what closing it would lock: what is posted in it and what still blocks. Reads only. */
export async function periodDetail(tx: Tx, input: { year: number; month: number }) {
  checkMonth(input.year, input.month);
  const list = await listPeriods(tx);
  const period = list.periods.find(row => row.year === input.year && row.month === input.month);
  if (!period) throw new NotFoundError('This month is not in the books / هذا الشهر غير موجود في الدفاتر');
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  const inMonth = { entryDate: { gte: businessDateToPrisma(period.from), lte: businessDateToPrisma(period.to) } };
  const [entries, sides, check, uncovered] = await Promise.all([
    tx.journalEntry.count({ where: inMonth }),
    tx.journalLine.groupBy({ by: ['side'], where: { entry: inMonth }, _sum: { amountUsd: true } }),
    completeness(tx, { to: period.to, pageSize: 1 }),
    uncoveredChanges(tx, settings.startDate, period.to),
  ]);
  const total = (side: string) => (sides.find(row => row.side === side)?._sum.amountUsd?.toFixed(2)) ?? '0.00';
  return { ...period, openingPosted: list.openingPosted, ended: period.to < todayInBusinessTimezone(), entries,
    debitUsd: total('DEBIT'), creditUsd: total('CREDIT'), missing: check.counts.MISSING, needsReview: check.counts.NEEDS_REVIEW, uncovered };
}

/** Saved changes up to a day that nothing covers yet. */
async function uncoveredChanges(tx: Tx, start: Date, to: string): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*) AS count FROM accounting_source_changes c
    WHERE c."businessDate" BETWEEN ${start} AND ${businessDateToPrisma(to)}
      AND NOT EXISTS(SELECT 1 FROM accounting_event_changes e WHERE e."changeId"=c.id)`;
  return Number(row.count);
}

/**
 * Admin-only. A month can close once it has ended and every captured event up to
 * its last day is posted or explained. Later postings for it move to the next
 * open month (R13); nothing already posted changes.
 */
export async function closePeriod(tx: Tx, input: { userId: string; year: number; month: number }) {
  checkMonth(input.year, input.month);
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!settings.openingEntryId) throw accountingError('Post the opening entry before closing a month', 'رحّل القيد الافتتاحي قبل إقفال أي شهر');
  const from = monthStart(input.year, input.month), to = monthEnd(input.year, input.month);
  if (businessDateToPrisma(to) < settings.startDate) throw accountingError('This month is before the accounting start', 'هذا الشهر يسبق بداية المحاسبة');
  if (to >= todayInBusinessTimezone()) throw accountingError('A month can be closed only after it ends', 'لا يمكن إقفال الشهر إلا بعد انتهائه');
  const period = await lockedPeriodForUpdate(tx, input.year, input.month);
  if (period.status === 'CLOSED') throw accountingError(`${from.slice(0, 7)} is already closed`, `الشهر ${from.slice(0, 7)} مقفل مسبقًا`);
  // Raw changes nothing covered may carry a money effect: they must be swept first.
  const uncovered = await uncoveredChanges(tx, settings.startDate, to);
  if (uncovered > 0) throw accountingError(`${uncovered} saved change(s) up to ${to} have no accounting event yet; re-capture them before closing`,
    `${uncovered} تغيير محفوظ حتى ${to} بلا حدث محاسبي بعد؛ أعد الالتقاط قبل الإقفال`);
  const check = await completeness(tx, { to, pageSize: 20 });
  const open = check.counts.MISSING + check.counts.NEEDS_REVIEW;
  if (open > 0) throw accountingError(`Post or review ${open} accounting event(s) up to ${to} before closing`, `رحّل أو راجع ${open} حدثًا محاسبيًا حتى ${to} قبل الإقفال`,
    { counts: check.counts });
  const closed = await tx.accountingPeriod.update({ where: { id: period.id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: input.userId } });
  await tx.accountingPeriodEvent.create({ data: { periodId: period.id, action: 'CLOSE', userId: input.userId } });
  return closed;
}

/** Admin-only; the note (typed or automatic) stays in the month's history. */
export async function reopenPeriod(tx: Tx, input: { userId: string; year: number; month: number; reason?: string }) {
  checkMonth(input.year, input.month);
  const reason = noteOr(input.reason, AUTO_NOTE.monthReopened);
  const period = await lockedPeriodForUpdate(tx, input.year, input.month);
  if (period.status !== 'CLOSED') throw accountingError(`${monthStart(input.year, input.month).slice(0, 7)} is already open`, `الشهر ${monthStart(input.year, input.month).slice(0, 7)} مفتوح مسبقًا`);
  const reopened = await tx.accountingPeriod.update({ where: { id: period.id }, data: { status: 'OPEN', closedAt: null, closedById: null } });
  await tx.accountingPeriodEvent.create({ data: { periodId: period.id, action: 'REOPEN', reason, userId: input.userId } });
  return reopened;
}
