import { openCaptureFailures, recapturedLateEvents } from './capture-failures';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { businessDateToPrisma, getBusinessTimezone, parseBusinessDate, prismaDateToBusinessDate, timestampToBusinessDate } from '../financial/domain/business-date';
import { AccountingService, samePosition, writeJournalEntry } from './accounting.service';
import { capturedEffects, operationalBalances } from './balances';
import { accountingError, AccountingDecimal as D } from './money';
import { NotFoundError } from '../../lib/errors';
import type { JournalLineInput, StoredAccountingSnapshot } from './types';

type Tx = Prisma.TransactionClient;
type Dec = InstanceType<typeof D>;

export interface OpeningRow {
  code: string; nameEn: string; nameAr: string; branchId: string; currency: 'USD' | 'LBP';
  customerId: string | null; supplierId: string | null; staffUserId: string | null; cashBoxId: string | null; productId: string | null; location: string | null;
  currentNative: string; capturedNative: string; openingNative: string; openingUsd: string;
}
export interface OpeningBlocker { code: string; message: string; messageAr: string; count?: number; sample?: string[] }
export interface OpeningPreview {
  startDate: string; captureLiveDate: string; lbpRate: string | null; homeBranchId: string | null; posted: boolean;
  rows: OpeningRow[]; capital: Array<{ branchId: string; side: 'DEBIT' | 'CREDIT'; amountUsd: string }>;
  totals: { debitUsd: string; creditUsd: string; capitalUsd: string }; blockers: OpeningBlocker[]; hash: string;
  /** Events the sweep rebuilt later from the current rows (listed apart; not a blocker unless they need review). */
  recapturedLate: Awaited<ReturnType<typeof recapturedLateEvents>>;
}

const firstOfMonth = (date: string) => /^\d{4}-\d{2}-01$/.test(date);
function nextMonthStart(date: string) {
  const [year, month] = date.split('-').map(Number);
  return `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01`;
}
function captureLiveDate(settings: { captureLiveAt: Date }) { return timestampToBusinessDate(getBusinessTimezone(), settings.captureLiveAt); }

/** The rule the owner set for the start date: first of a month, not before capture went live. */
export function startDateProblem(startDate: string, liveDate: string): OpeningBlocker | null {
  try { parseBusinessDate(startDate); } catch { return { code: 'START_DATE_INVALID', message: 'Use a valid start date', messageAr: 'استخدم تاريخ بداية صالحًا' }; }
  const suggestion = firstOfMonth(liveDate) ? liveDate : nextMonthStart(liveDate);
  if (!firstOfMonth(startDate)) return { code: 'START_DATE_NOT_MONTH_START', message: `The start date must be the first day of a month, for example ${suggestion}`, messageAr: `يجب أن يكون تاريخ البداية أول يوم في الشهر، مثل ${suggestion}` };
  if (startDate < liveDate) return { code: 'START_BEFORE_CAPTURE', message: `Accounting capture started on ${liveDate}; choose ${suggestion} or later`, messageAr: `بدأ التقاط العمليات المحاسبية في ${liveDate}؛ اختر ${suggestion} أو بعده` };
  return null;
}

async function officialLbpRate(tx: Tx, startDate: string): Promise<Dec | null> {
  const row = await tx.exchangeRate.findFirst({ where: { fromCurrency: 'USD', toCurrency: 'LBP', effectiveFrom: { lte: businessDateToPrisma(startDate) } }, orderBy: { effectiveFrom: 'desc' } });
  return row ? new D(row.rate.toString()) : null;
}

/**
 * Opening = current operational balances minus the captured effects of every
 * event dated on or after the start date. Native amounts roll back exactly; LBP
 * balances are valued at the official rate effective on the start date. Owner
 * capital balances each branch.
 */
export async function openingPreview(tx: Tx, requestedStart?: string): Promise<OpeningPreview> {
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  const startDate = requestedStart ?? prismaDateToBusinessDate(settings.startDate);
  const liveDate = captureLiveDate(settings);
  const blockers: OpeningBlocker[] = [];
  const problem = startDateProblem(startDate, liveDate);
  if (problem) blockers.push(problem);
  if (settings.openingEntryId) blockers.push({ code: 'OPENING_POSTED', message: 'The opening entry is already posted', messageAr: 'تم ترحيل القيد الافتتاحي سابقًا' });
  if (!settings.homeBranchId) {
    blockers.push({ code: 'HOME_BRANCH_MISSING', message: 'Choose the home branch for unassigned stock', messageAr: 'اختر الفرع الرئيسي للمخزون غير الموزع' });
    return { startDate, captureLiveDate: liveDate, lbpRate: null, homeBranchId: null, posted: Boolean(settings.openingEntryId), rows: [], capital: [], totals: { debitUsd: '0.00', creditUsd: '0.00', capitalUsd: '0.00' }, blockers, hash: '', recapturedLate: [] };
  }
  const home = settings.homeBranchId;
  const start = problem?.code === 'START_DATE_INVALID' ? settings.startDate : businessDateToPrisma(startDate);
  const current = await operationalBalances(tx, home);
  const effects = await capturedEffects(tx, { businessDate: { gte: start } }, home);
  // A roll-back is only as good as the captured history behind it.
  const uncovered = await tx.$queryRaw<Array<{ sourceType: string; count: bigint }>>`
    SELECT c."sourceType", count(*) AS count FROM accounting_source_changes c
    WHERE c."businessDate">=${start} AND NOT EXISTS(SELECT 1 FROM accounting_event_changes e WHERE e."changeId"=c.id) GROUP BY 1 ORDER BY 1`;
  if (uncovered.length) blockers.push({ code: 'UNCAPTURED_CHANGES', message: 'Some saved changes after the start date have no accounting event', messageAr: 'بعض التغييرات بعد تاريخ البداية ليس لها حدث محاسبي',
    count: uncovered.reduce((sum, row) => sum + Number(row.count), 0), sample: uncovered.map(row => `${row.sourceType}: ${row.count}`) });
  const failed = await openCaptureFailures(tx, 10);
  if (failed.count) blockers.push({ code: 'CAPTURE_FAILURES', message: 'Some saved changes could not be captured; use Retry capture', messageAr: 'تعذر التقاط بعض التغييرات المحفوظة؛ استخدم إعادة الالتقاط',
    count: failed.count, sample: failed.rows.map(row => `${row.sourceType}:${row.sourceId}: ${row.message.slice(0, 120)}`) });
  // The shop has no sales VAT, and after the opening a sale that carries VAT is refused. Every
  // install gets an 11% default profile, so catch it here, before the books open.
  const taxed = await tx.$queryRaw<Array<{ code: string; rate: string }>>`
    SELECT p.code, r."ratePercent"::text AS rate FROM tax_profiles p JOIN tax_rates r ON r.id=p."taxRateId"
    WHERE p."isActive" AND r."isActive" AND r."ratePercent">0 AND (r."effectiveTo" IS NULL OR r."effectiveTo">=${start})
      AND (p."isDefault" OR EXISTS(SELECT 1 FROM products pr WHERE pr."taxProfileId"=p.id AND pr."isActive")) ORDER BY 1`;
  if (taxed.length) blockers.push({ code: 'SALES_TAX_PROFILE', message: 'Sales would carry VAT, but this shop has no sales VAT and taxed sales are refused once the books open; make the default tax profile (and any product profile) zero-rated', messageAr: 'ستُحتسب ضريبة على المبيعات، لكن هذا المحل لا يفرض ضريبة مبيعات وتُرفض المبيعات الخاضعة للضريبة بعد فتح الدفاتر؛ اجعل ملف الضريبة الافتراضي (وأي ملف لمنتج) بنسبة صفر',
    count: taxed.length, sample: taxed.map(row => `${row.code}: ${row.rate}%`) });
  const review = await tx.$queryRaw<Array<{ sourceType: string; sourceId: string }>>`
    SELECT "sourceType","sourceId" FROM accounting_events e WHERE "businessDate">=${start} AND jsonb_array_length(COALESCE(snapshot->'diagnostics','[]'::jsonb))>0
      AND NOT EXISTS(SELECT 1 FROM accounting_event_resolutions r WHERE r."eventId"=e.id) ORDER BY "capturedAt" LIMIT 50`;
  if (review.length) blockers.push({ code: 'EVENTS_NEED_REVIEW', message: 'Some captured events after the start date need an admin review', messageAr: 'بعض الأحداث بعد تاريخ البداية تحتاج إلى مراجعة المسؤول',
    count: review.length, sample: review.map(row => `${row.sourceType}:${row.sourceId}`) });

  const rate = await officialLbpRate(tx, startDate);
  const keys = new Set([...current.rows.keys(), ...effects.rows.keys()]);
  const accounts = new Map((await tx.ledgerAccount.findMany({ where: { code: { in: [...new Set([...keys].map(key => key.split('|')[0]))] } } })).map(row => [row.code, row]));
  const rows: OpeningRow[] = [];
  const capital = new Map<string, Dec>();
  let missingRate = false;
  for (const id of [...keys].sort()) {
    const now = current.get(id), effect = effects.get(id), base = (now ?? effect)!;
    const usdOnly = ['370001', '370002'].includes(base.code);
    const native = (now?.native ?? new D(0)).minus(effect?.native ?? 0);
    if (native.eq(0)) continue;
    let usd: Dec;
    if (usdOnly || base.currency === 'USD') usd = native;
    else if (rate) usd = native.div(rate).toDecimalPlaces(2);
    else { missingRate = true; usd = new D(0); }
    const account = accounts.get(base.code)!;
    rows.push({ code: base.code, nameEn: account.nameEn, nameAr: account.nameAr, branchId: base.branchId, currency: base.currency,
      customerId: base.customerId ?? null, supplierId: base.supplierId ?? null, staffUserId: base.staffUserId ?? null, cashBoxId: base.cashBoxId ?? null,
      productId: base.productId ?? null, location: base.location ?? null,
      currentNative: (now?.native ?? new D(0)).toFixed(base.currency === 'LBP' ? 0 : 2), capturedNative: (effect?.native ?? new D(0)).toFixed(base.currency === 'LBP' ? 0 : 2),
      openingNative: native.toFixed(base.currency === 'LBP' ? 0 : 2), openingUsd: usd.toFixed(2) });
    capital.set(base.branchId, (capital.get(base.branchId) ?? new D(0)).minus(usd));
  }
  if (missingRate) blockers.push({ code: 'LBP_RATE_MISSING', message: `Enter the official LBP rate effective on ${startDate}`, messageAr: `أدخل سعر الليرة الرسمي المعتمد في ${startDate}` });
  const capitalRows = [...capital.entries()].filter(([, value]) => !value.eq(0)).sort(([a], [b]) => a.localeCompare(b))
    .map(([branchId, value]) => ({ branchId, side: value.gt(0) ? 'DEBIT' as const : 'CREDIT' as const, amountUsd: value.abs().toFixed(2) }));
  // The server refuses an empty opening, so the preview must not call it ready.
  if (!blockers.length && rows.length + capitalRows.length < 2) blockers.push({ code: 'NO_BALANCES', message: 'There are no balances to open on the start date', messageAr: 'لا توجد أرصدة لفتحها في تاريخ البداية' });
  let debit = new D(0), credit = new D(0);
  for (const row of rows) { const usd = new D(row.openingUsd); if (usd.gte(0)) debit = debit.plus(usd); else credit = credit.plus(usd.abs()); }
  const capitalNet = [...capital.values()].reduce((sum, value) => sum.plus(value), new D(0));
  for (const row of capitalRows) { if (row.side === 'DEBIT') debit = debit.plus(row.amountUsd); else credit = credit.plus(row.amountUsd); }
  const hash = createHash('sha256').update(JSON.stringify({ startDate, rate: rate?.toFixed(6) ?? null, rows: rows.map(row => [row.code, row.branchId, row.currency, row.customerId, row.supplierId, row.staffUserId, row.cashBoxId, row.productId, row.location, row.openingNative, row.openingUsd]), capitalRows })).digest('hex');
  return { startDate, captureLiveDate: liveDate, lbpRate: rate?.toFixed(6) ?? null, homeBranchId: home, posted: Boolean(settings.openingEntryId), rows, capital: capitalRows,
    totals: { debitUsd: debit.toFixed(2), creditUsd: credit.toFixed(2), capitalUsd: capitalNet.negated().toFixed(2) }, blockers, hash,
    recapturedLate: await recapturedLateEvents(tx, start) };
}

function openingLines(preview: OpeningPreview, accountIds: Map<string, string>): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  for (const row of preview.rows) {
    const native = new D(row.openingNative), usd = new D(row.openingUsd);
    lines.push({ accountId: accountIds.get(row.code)!, side: native.gt(0) ? 'DEBIT' : 'CREDIT', amountUsd: usd.abs().toFixed(2), nativeAmount: native.abs().toFixed(row.currency === 'LBP' ? 0 : 2),
      currency: row.currency, exchangeRate: row.currency === 'USD' ? '1' : preview.lbpRate!,
      branchId: row.branchId, description: 'Opening balance / رصيد افتتاحي', customerId: row.customerId, supplierId: row.supplierId, staffUserId: row.staffUserId,
      cashBoxId: row.cashBoxId, productId: row.productId, location: row.location as JournalLineInput['location'] });
  }
  for (const row of preview.capital) {
    lines.push({ accountKey: 'OWNER_CAPITAL', side: row.side, amountUsd: row.amountUsd, nativeAmount: row.amountUsd, currency: 'USD', exchangeRate: '1', branchId: row.branchId,
      description: 'Opening owner capital (balancing) / رأس مال المالك الافتتاحي (موازنة)' });
  }
  return lines;
}

/** Admin-only, once: posts the previewed opening, then catches up every later event. */
export async function postOpening(tx: Tx, input: { userId: string; startDate: string; hash: string }) {
  await tx.$queryRaw`SELECT id FROM accounting_settings WHERE id=1 FOR UPDATE`;
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (settings.openingEntryId) throw accountingError('The opening entry is already posted', 'تم ترحيل القيد الافتتاحي سابقًا');
  const preview = await openingPreview(tx, input.startDate);
  if (preview.blockers.length) throw accountingError(`Opening is blocked: ${preview.blockers.map(item => item.message).join('; ')}`, `القيد الافتتاحي متوقف: ${preview.blockers.map(item => item.messageAr).join('؛ ')}`, { blockers: preview.blockers });
  if (preview.hash !== input.hash) throw accountingError('Balances changed since the preview; review the preview again', 'تغيرت الأرصدة منذ المعاينة؛ راجع المعاينة مرة أخرى');
  const start = businessDateToPrisma(input.startDate);
  await tx.accountingSettings.update({ where: { id: 1 }, data: { startDate: start } });
  const year = Number(input.startDate.slice(0, 4)), month = Number(input.startDate.slice(5, 7));
  await tx.$executeRaw`INSERT INTO accounting_periods (id,year,month) VALUES (gen_random_uuid(),${year},${month}) ON CONFLICT (year,month) DO NOTHING`;
  const period = await tx.accountingPeriod.findUniqueOrThrow({ where: { year_month: { year, month } } });
  if (period.status !== 'OPEN') throw accountingError('Reopen the start month before posting the opening', 'أعد فتح شهر البداية قبل ترحيل القيد الافتتاحي');
  const accountIds = new Map((await tx.ledgerAccount.findMany({ where: { code: { in: [...new Set(preview.rows.map(row => row.code))] } }, select: { id: true, code: true } })).map(row => [row.code, row.id]));
  const lines = openingLines(preview, accountIds);
  if (lines.length < 2) throw accountingError('There are no balances to open', 'لا توجد أرصدة لفتحها');
  const entry = await writeJournalEntry(tx, { sourceType: 'OPENING', sourceId: input.startDate, sourceRevision: 0, sourceEvent: 'POST', entryDate: start, kind: 'OPENING',
    memo: `Opening balances ${input.startDate} / الأرصدة الافتتاحية`, createdById: input.userId, lines });
  // The cut-off is the newest capture time at posting, on the same clock that stamps
  // capturedAt: events up to it are inside the opening, anything captured later is not.
  await tx.$executeRaw`UPDATE accounting_settings SET "openingEntryId"=${entry.id}::uuid, "enabledAt"=COALESCE((SELECT max("capturedAt") FROM accounting_events),'1970-01-01'::timestamp) WHERE id=1`;
  const caught = await catchUp(tx);
  return { entryId: entry.id, number: entry.number, caughtUp: caught };
}

/** Posts captured events not yet in the ledger, in capture order; replays post nothing new. */
export async function catchUp(tx: Tx) {
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!settings.openingEntryId) throw accountingError('Post the opening entry first', 'رحّل القيد الافتتاحي أولًا');
  const events = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT e.id FROM accounting_events e
    WHERE (e."businessDate">=${settings.startDate} OR e."capturedAt">${settings.enabledAt})
      AND NOT EXISTS(SELECT 1 FROM journal_entries j WHERE j."eventId"=e.id)
      -- Events kept for admin review are listed by completeness and block month close; they are not posted blindly.
      AND jsonb_array_length(COALESCE(e.snapshot->'diagnostics','[]'::jsonb))=0
    ORDER BY e."capturedAt", e."sourceType", e."sourceId", e."sourceRevision"`;
  let posted = 0;
  for (const event of events) if ((await AccountingService.post(tx, event)).status === 'POSTED') posted++;
  return { examined: events.length, posted };
}

export type EventStatus = 'POSTED' | 'OPENING_ABSORBED' | 'NO_MONETARY_EFFECT' | 'WAITING_FOR_OPENING' | 'MISSING' | 'NEEDS_REVIEW' | 'RESOLVED';
type StoredEvent = Prisma.AccountingEventGetPayload<{ include: { journals: { select: { id: true; number: true; entryDate: true } }; resolution: true } }>;
function describeEvent(event: StoredEvent, settings: { openingEntryId: string | null; enabledAt: Date | null; startDate: Date }) {
  const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
  let status: EventStatus;
  // An event inside the opening no longer affects the books, whatever its notes say.
  const absorbed = Boolean(settings.openingEntryId && settings.enabledAt && event.businessDate < settings.startDate && event.capturedAt <= settings.enabledAt);
  if (event.journals.length) status = 'POSTED';
  else if (absorbed) status = 'OPENING_ABSORBED';
  // An admin rebuilt it as a new event or accepted it with no ledger effect.
  else if (event.resolution) status = 'RESOLVED';
  else if (snapshot.diagnostics?.length) status = 'NEEDS_REVIEW';
  else if (samePosition(snapshot.lines ?? [], snapshot.beforeLines ?? [])) status = 'NO_MONETARY_EFFECT';
  else if (!settings.openingEntryId) status = 'WAITING_FOR_OPENING';
  else status = 'MISSING';
  return { eventId: event.id, sourceType: event.sourceType, sourceId: event.sourceId, sourceRevision: event.sourceRevision, kind: event.kind,
    businessDate: prismaDateToBusinessDate(event.businessDate), capturedAt: event.capturedAt.toISOString(), status,
    journals: event.journals.map(journal => ({ id: journal.id, number: journal.number, entryDate: prismaDateToBusinessDate(journal.entryDate) })), diagnostics: snapshot.diagnostics ?? [],
    recapturedLate: snapshot.recapturedLate ?? null,
    resolution: event.resolution ? { action: event.resolution.action, reason: event.resolution.reason, newEventId: event.resolution.newEventId, userId: event.resolution.userId,
      resolvedAt: event.resolution.resolvedAt.toISOString() } : null,
    positionChanged: !samePosition(snapshot.lines ?? [], snapshot.beforeLines ?? []) };
}

type MovedLine = { accountId: string; side: string; amountUsd: unknown };
/** Per account: what `lines` hold minus what `before` held, in USD. */
export function movedByAccount(lines: readonly MovedLine[], before: readonly MovedLine[], accounts: Array<{ id: string; code: string; nameEn: string; nameAr: string }>) {
  const byId = new Map(accounts.map(account => [account.id, account]));
  const moved = new Map<string, Dec>();
  for (const [list, sign] of [[lines, 1], [before, -1]] as const) {
    for (const line of list) moved.set(line.accountId, (moved.get(line.accountId) ?? new D(0)).plus(new D(String(line.amountUsd)).mul(line.side === 'DEBIT' ? sign : -sign)));
  }
  return [...moved.entries()].filter(([, value]) => !value.eq(0)).map(([accountId, value]) => ({
    code: byId.get(accountId)?.code ?? '', nameEn: byId.get(accountId)?.nameEn ?? '', nameAr: byId.get(accountId)?.nameAr ?? '',
    side: value.gt(0) ? 'DEBIT' as const : 'CREDIT' as const, amountUsd: value.abs().toFixed(2) })).sort((a, b) => a.code.localeCompare(b.code));
}

/** One event with what it would move, for the review page. Reads only. */
export async function eventDetail(tx: Tx, eventId: string) {
  const [event, settings, accounts] = await Promise.all([
    tx.accountingEvent.findUnique({ where: { id: eventId }, include: { journals: { select: { id: true, number: true, entryDate: true } }, resolution: true } }),
    tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } }),
    tx.ledgerAccount.findMany({ select: { id: true, code: true, nameEn: true, nameAr: true } }),
  ]);
  if (!event) throw new NotFoundError('Accounting event not found / الحدث المحاسبي غير موجود');
  const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
  const effect = movedByAccount(snapshot.lines ?? [], snapshot.beforeLines ?? [], accounts);
  return { ...describeEvent(event, settings), effect };
}

/**
 * The same comparison as `samePosition`, in the database: two lists of lines hold
 * the same position when their normalized lines match in any order.
 */
const positionSql = (lines: Prisma.Sql) => Prisma.sql`ARRAY(
  SELECT jsonb_build_array(l->'accountId', l->'branchId', l->'side', round((l->>'amountUsd')::numeric,2)::text, round((l->>'nativeAmount')::numeric,2)::text,
    l->'currency', round((l->>'exchangeRate')::numeric,6)::text, l->>'customerId', l->>'supplierId', l->>'staffUserId', l->>'cashBoxId', l->>'chequeId',
    l->>'productId', l->>'location', l->>'transferId', l->>'exactInventoryUsd')::text AS line
  FROM jsonb_array_elements(${lines}) l ORDER BY 1)`;
const nowLines = Prisma.sql`COALESCE(p.lines,'[]'::jsonb)`, wasLines = Prisma.sql`COALESCE(p."beforeLines",'[]'::jsonb)`;

/** `describeEvent`'s status, decided by the database so a page never reads every stored event. */
const statusSql = Prisma.sql`CASE
  WHEN EXISTS(SELECT 1 FROM journal_entries j WHERE j."eventId"=e.id) THEN 'POSTED'
  WHEN s."openingEntryId" IS NOT NULL AND s."enabledAt" IS NOT NULL AND e."businessDate"<s."startDate" AND e."capturedAt"<=s."enabledAt" THEN 'OPENING_ABSORBED'
  WHEN EXISTS(SELECT 1 FROM accounting_event_resolutions r WHERE r."eventId"=e.id) THEN 'RESOLVED'
  WHEN COALESCE(p.diagnostics,'[]'::jsonb)<>'[]'::jsonb THEN 'NEEDS_REVIEW'
  -- The lines are only read one by one when both sides have as many.
  WHEN CASE WHEN jsonb_array_length(${nowLines})=jsonb_array_length(${wasLines}) THEN ${positionSql(nowLines)}=${positionSql(wasLines)} ELSE false END THEN 'NO_MONETARY_EFFECT'
  WHEN s."openingEntryId" IS NULL THEN 'WAITING_FOR_OPENING'
  ELSE 'MISSING' END`;

/** Every captured event is accounted for, explained, or listed as a problem. */
export async function completeness(tx: Tx, input: { from?: string; to?: string; status?: EventStatus; page?: number; pageSize?: number } = {}) {
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  const page = input.page ?? 1, pageSize = input.pageSize ?? 100;
  const [found] = await tx.$queryRaw<Array<{ counts: Partial<Record<EventStatus, number>>; late: number; ids: string[] }>>`
    WITH described AS MATERIALIZED (
      SELECT e.id, e."capturedAt", e."sourceRevision", p."recapturedLate" IS NOT NULL AS late, ${statusSql} AS status
      FROM accounting_events e CROSS JOIN accounting_settings s
        -- Unpacks each stored snapshot once.
        CROSS JOIN LATERAL jsonb_to_record(e.snapshot) AS p(lines jsonb, "beforeLines" jsonb, diagnostics jsonb, "recapturedLate" jsonb)
      WHERE s.id=1 ${input.from ? Prisma.sql`AND e."businessDate">=${businessDateToPrisma(input.from)}::date` : Prisma.empty}
        ${input.to ? Prisma.sql`AND e."businessDate"<=${businessDateToPrisma(input.to)}::date` : Prisma.empty})
    SELECT COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM described GROUP BY 1) c), '{}'::jsonb) AS counts,
      (SELECT count(*)::int FROM described WHERE late) AS late,
      ARRAY(SELECT id::text FROM described ${input.status ? Prisma.sql`WHERE status=${input.status}` : Prisma.empty}
        ORDER BY "capturedAt", "sourceRevision", id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}) AS ids`;
  const counts: Record<EventStatus, number> = { POSTED: 0, OPENING_ABSORBED: 0, NO_MONETARY_EFFECT: 0, WAITING_FOR_OPENING: 0, MISSING: 0, NEEDS_REVIEW: 0, RESOLVED: 0, ...found.counts };
  // Only the rows on this page are read in full.
  const byId = new Map((await tx.accountingEvent.findMany({ where: { id: { in: found.ids } }, include: { journals: { select: { id: true, number: true, entryDate: true } }, resolution: true } }))
    .map(event => [event.id, describeEvent(event, settings)]));
  const rows = found.ids.map(id => byId.get(id)!);
  const total = input.status ? counts[input.status] : Object.values(counts).reduce((sum, value) => sum + value, 0);
  const uncovered = await tx.$queryRaw<Array<{ sourceType: string; count: bigint }>>`
    SELECT c."sourceType", count(*) AS count FROM accounting_source_changes c
    WHERE c."businessDate">=${settings.startDate} AND NOT EXISTS(SELECT 1 FROM accounting_event_changes e WHERE e."changeId"=c.id) GROUP BY 1 ORDER BY 1`;
  const captureFailures = await openCaptureFailures(tx);
  return { complete: counts.MISSING === 0 && counts.NEEDS_REVIEW === 0 && uncovered.length === 0 && captureFailures.count === 0, counts, captureFailures,
    recapturedLate: found.late,
    uncapturedChanges: uncovered.map(row => ({ sourceType: row.sourceType, count: Number(row.count) })),
    total, page, pageSize, rows };
}

/** Start date and home branch can change only until the opening is posted. */
export async function updateAccountingSettings(tx: Tx, input: { startDate?: string; homeBranchId?: string }) {
  await tx.$queryRaw`SELECT id FROM accounting_settings WHERE id=1 FOR UPDATE`;
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (settings.openingEntryId) throw accountingError('Accounting settings are locked after the opening entry', 'إعدادات المحاسبة مقفلة بعد القيد الافتتاحي');
  if (input.startDate) {
    const problem = startDateProblem(input.startDate, captureLiveDate(settings));
    if (problem) throw accountingError(problem.message, problem.messageAr);
  }
  if (input.homeBranchId && !(await tx.branch.findFirst({ where: { id: input.homeBranchId, isActive: true } }))) throw accountingError('Choose an active branch', 'اختر فرعًا نشطًا');
  return tx.accountingSettings.update({ where: { id: 1 }, data: { ...(input.startDate ? { startDate: businessDateToPrisma(input.startDate) } : {}), ...(input.homeBranchId ? { homeBranchId: input.homeBranchId } : {}) } });
}

