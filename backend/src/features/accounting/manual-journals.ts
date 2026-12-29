import type { Prisma } from '@prisma/client';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { writeJournalEntry } from './accounting.service';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { accountingError, AccountingDecimal as D } from './money';
import type { JournalLineInput } from './types';

type Tx = Prisma.TransactionClient;
export interface ManualLineInput {
  accountId: string; side: 'DEBIT' | 'CREDIT'; branchId: string; currency: 'USD' | 'LBP';
  nativeAmount: string; amountUsd?: string; description?: string;
}
export interface ManualJournalInput { userId: string; requestId: string; entryDate: string; reason?: string; lines: ManualLineInput[] }

async function openMonth(tx: Tx, date: string) {
  await tx.$queryRaw`SELECT id FROM accounting_settings WHERE id=1 FOR SHARE`;
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!settings.openingEntryId) throw accountingError('Post the opening entry before manual journals', 'رحّل القيد الافتتاحي قبل القيود اليدوية');
  const day = businessDateToPrisma(parseBusinessDate(date));
  if (day < settings.startDate) throw accountingError('The date is before the accounting start', 'التاريخ يسبق بداية المحاسبة');
  if (date > todayInBusinessTimezone()) throw accountingError('A manual journal cannot be dated in the future', 'لا يمكن تأريخ قيد يدوي في المستقبل');
  const year = day.getUTCFullYear(), month = day.getUTCMonth() + 1;
  await tx.$executeRaw`INSERT INTO accounting_periods (id,year,month) VALUES (gen_random_uuid(),${year},${month}) ON CONFLICT (year,month) DO NOTHING`;
  await tx.$queryRaw`SELECT id FROM accounting_periods WHERE year=${year} AND month=${month} FOR SHARE`;
  const period = await tx.accountingPeriod.findUniqueOrThrow({ where: { year_month: { year, month } } });
  // Manual journals never move silently: the admin picks an open month.
  if (period.status !== 'OPEN') throw accountingError(`${date.slice(0, 7)} is closed; choose a date in an open month`, `الشهر ${date.slice(0, 7)} مقفل؛ اختر تاريخًا في شهر مفتوح`);
  return day;
}

interface ComparedLine { accountId: string; side: string; branchId: string; currency: string; nativeAmount: unknown; amountUsd?: unknown; description?: string }
/** A line without its own note is stored with the journal's note. */
const lineKey = (note: string) => (line: ComparedLine) =>
  JSON.stringify([line.accountId, line.side, line.branchId, line.currency, new D(String(line.nativeAmount)).toFixed(2),
    new D(String(line.currency === 'USD' ? line.nativeAmount : line.amountUsd ?? 0)).toFixed(2), line.description?.trim() || note]);

/** A repeated request is the same journal only when nothing in it changed. */
function sameRequest(existing: { entryDate: Date; memo: string; lines: ComparedLine[] }, input: ManualJournalInput, note: string) {
  return prismaDateToBusinessDate(existing.entryDate) === input.entryDate && existing.memo === note
    && JSON.stringify(existing.lines.map(lineKey(note)).sort()) === JSON.stringify(input.lines.map(lineKey(note)).sort());
}

/**
 * Admin-only adjustments for accounts that no business operation owns. They must
 * balance exactly in USD (no automatic rounding), carry a note (typed or automatic), sit in an open
 * month and never touch a control account; the database refuses that too.
 */
export async function createManualJournal(tx: Tx, input: ManualJournalInput) {
  const reason = noteOr(input.reason, AUTO_NOTE.journalRecorded);
  const existing = await tx.journalEntry.findFirst({ where: { sourceType: 'MANUAL', sourceId: input.requestId, kind: 'MANUAL' }, include: { lines: true } });
  if (existing) {
    // An edited retry must not be answered with the old journal as if it were saved.
    if (!sameRequest(existing, input, reason)) throw accountingError(`${existing.number} was already posted from an earlier try; check the journal before posting again`, `تم ترحيل ${existing.number} في محاولة سابقة؛ تحقّق من اليومية`,
      { posted: { id: existing.id, number: existing.number } });
    return existing;
  }
  if (input.lines.length < 2) throw accountingError('A manual journal needs at least two lines', 'يحتاج القيد اليدوي إلى سطرين على الأقل');
  const day = await openMonth(tx, input.entryDate);
  const accounts = new Map((await tx.ledgerAccount.findMany({ where: { id: { in: input.lines.map(line => line.accountId) } } })).map(row => [row.id, row]));
  const branches = new Set((await tx.branch.findMany({ where: { id: { in: input.lines.map(line => line.branchId) } }, select: { id: true } })).map(row => row.id));
  let net = new D(0);
  const lines: JournalLineInput[] = input.lines.map((line, index) => {
    const account = accounts.get(line.accountId);
    const at = `line ${index + 1}`;
    if (!account || !account.isPostable || !account.isActive) throw accountingError(`Choose an active leaf account on ${at}`, `اختر حسابًا فرعيًا نشطًا في السطر ${index + 1}`);
    if (account.isControl) throw accountingError(`${account.code} ${account.nameEn} is kept by business operations; record the operation instead (${at})`, `الحساب ${account.code} ${account.nameAr} تديره العمليات؛ سجّل العملية بدلًا من ذلك (السطر ${index + 1})`);
    if (!branches.has(line.branchId)) throw accountingError(`Choose a branch on ${at}`, `اختر فرعًا في السطر ${index + 1}`);
    const native = new D(line.nativeAmount);
    if (!native.isFinite() || native.lte(0) || native.decimalPlaces() > (line.currency === 'LBP' ? 0 : 2)) throw accountingError(`Enter a positive amount on ${at}`, `أدخل مبلغًا موجبًا في السطر ${index + 1}`);
    let usd = native;
    if (line.currency === 'LBP') {
      if (!line.amountUsd) throw accountingError(`Enter the USD value of the LBP amount on ${at}`, `أدخل القيمة بالدولار لمبلغ الليرة في السطر ${index + 1}`);
      usd = new D(line.amountUsd);
      if (!usd.isFinite() || usd.lte(0) || usd.decimalPlaces() > 2) throw accountingError(`Enter a positive USD value on ${at}`, `أدخل قيمة موجبة بالدولار في السطر ${index + 1}`);
    }
    net = net.plus(line.side === 'DEBIT' ? usd : usd.negated());
    return { accountId: line.accountId, side: line.side, branchId: line.branchId, currency: line.currency, nativeAmount: native.toFixed(line.currency === 'LBP' ? 0 : 2),
      amountUsd: usd.toFixed(2), exchangeRate: line.currency === 'USD' ? '1' : native.div(usd).toDecimalPlaces(6).toFixed(6), description: line.description?.trim() || reason };
  });
  if (!net.eq(0)) throw accountingError(`Debits and credits differ by USD ${net.abs().toFixed(2)}`, `يختلف المدين عن الدائن بمبلغ ${net.abs().toFixed(2)} دولار`);
  const entry = await writeJournalEntry(tx, { sourceType: 'MANUAL', sourceId: input.requestId, sourceRevision: 0, sourceEvent: 'POST', entryDate: day, kind: 'MANUAL', memo: reason, createdById: input.userId, lines });
  return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: { lines: true } });
}

/** A manual journal is corrected by a full reversal in an open month; the original is never edited. */
export async function reverseManualJournal(tx: Tx, input: { userId: string; entryId: string; entryDate: string; reason?: string }) {
  const reason = noteOr(input.reason, AUTO_NOTE.journalReversed);
  const original = await tx.journalEntry.findUnique({ where: { id: input.entryId }, include: { lines: { orderBy: { position: 'asc' } }, reversal: true } });
  if (!original || original.kind !== 'MANUAL') throw accountingError('Only manual journals can be reversed here', 'يمكن عكس القيود اليدوية فقط هنا');
  if (original.reversal) throw accountingError(`${original.number} is already reversed by ${original.reversal.number}`, `القيد ${original.number} معكوس سابقًا بالقيد ${original.reversal.number}`);
  if (input.entryDate < prismaDateToBusinessDate(original.entryDate)) throw accountingError('The reversal cannot be dated before the original', 'لا يمكن أن يسبق تاريخ القيد العكسي القيد الأصلي');
  const day = await openMonth(tx, input.entryDate);
  const lines: JournalLineInput[] = original.lines.map(line => ({ accountId: line.accountId, side: line.side === 'DEBIT' ? 'CREDIT' : 'DEBIT', branchId: line.branchId,
    currency: line.currency, nativeAmount: line.nativeAmount.toString(), amountUsd: line.amountUsd.toFixed(2), exchangeRate: line.exchangeRate.toString(), description: line.description }));
  const entry = await writeJournalEntry(tx, { sourceType: 'MANUAL', sourceId: original.sourceId, sourceRevision: 0, sourceEvent: 'REVERSAL:POST', entryDate: day, kind: 'REVERSAL',
    memo: `Reversal of ${original.number} / عكس ${original.number} — ${reason}`, createdById: input.userId, reversalOfId: original.id, lines });
  return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: { lines: true } });
}
