import { Prisma } from '@prisma/client';
import { businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { samePosition } from './accounting.service';
import { controlFamilies, homeBranch, ledgerBalances, operationalBalances, type BalanceMap, type BalanceRow } from './balances';
import { accountingError, AccountingDecimal as D } from './money';
import { NotFoundError } from '../../lib/errors';
import { sourceTables } from './source-context';
import type { ResolvedJournalLine, StoredAccountingSnapshot } from './types';

type Tx = Prisma.TransactionClient;
type Dec = InstanceType<typeof D>;
export interface ReportFilter { from?: string; to?: string; branchId?: string }
const money = (value: Dec | Prisma.Decimal | string | number) => new D(value.toString()).toFixed(2);
const day = (value: string) => businessDateToPrisma(value);

async function accountMap(tx: Tx) {
  const rows = await tx.ledgerAccount.findMany({ select: { id: true, code: true, nameEn: true, nameAr: true, accountClass: true, nature: true, isControl: true } });
  return new Map(rows.map(row => [row.id, row]));
}
/** The journal: every entry in date and number order with its lines. */
export async function journalReport(tx: Tx, input: ReportFilter & { sourceType?: string; page?: number; pageSize?: number }) {
  const where: Prisma.JournalEntryWhereInput = {
    entryDate: { ...(input.from ? { gte: day(input.from) } : {}), ...(input.to ? { lte: day(input.to) } : {}) },
    ...(input.sourceType ? { sourceType: input.sourceType } : {}),
    ...(input.branchId ? { lines: { some: { branchId: input.branchId } } } : {}),
  };
  const page = input.page ?? 1, pageSize = input.pageSize ?? 50;
  const [total, entries, accounts] = await Promise.all([
    tx.journalEntry.count({ where }),
    tx.journalEntry.findMany({ where, orderBy: [{ entryDate: 'asc' }, { number: 'asc' }], skip: (page - 1) * pageSize, take: pageSize, select: entrySelect }),
    accountMap(tx),
  ]);
  return { total, page, pageSize, entries: await describeEntries(tx, entries, accounts) };
}

/** Only the columns the journal shows. */
const entrySelect = {
  id: true, number: true, entryDate: true, kind: true, memo: true, sourceType: true, sourceId: true, sourceRevision: true, sourceEvent: true, createdById: true, createdAt: true,
  reversalOf: { select: { number: true } }, reversal: { select: { number: true } },
  lines: { orderBy: { position: 'asc' }, select: { side: true, amountUsd: true, currency: true, nativeAmount: true, exchangeRate: true, branchId: true, description: true, accountId: true,
    customerId: true, supplierId: true, staffUserId: true, cashBoxId: true, productId: true, location: true } },
} satisfies Prisma.JournalEntrySelect;

/** One entry, for its own page and the page that reverses it. */
export async function journalEntryDetail(tx: Tx, entryId: string) {
  const [entry, accounts] = await Promise.all([tx.journalEntry.findUnique({ where: { id: entryId }, select: entrySelect }), accountMap(tx)]);
  if (!entry) throw new NotFoundError('Journal entry not found / القيد غير موجود');
  return (await describeEntries(tx, [entry], accounts))[0];
}

async function describeEntries(tx: Tx, entries: Array<Prisma.JournalEntryGetPayload<{ select: typeof entrySelect }>>, accounts: Awaited<ReturnType<typeof accountMap>>) {
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(entries.map(entry => entry.createdById))] } }, select: { id: true, fullName: true } })).map(user => [user.id, user.fullName]));
  return entries.map(entry => ({
    id: entry.id, number: entry.number, entryDate: prismaDateToBusinessDate(entry.entryDate), kind: entry.kind, memo: entry.memo,
    sourceType: entry.sourceType, sourceId: entry.sourceId, sourceRevision: entry.sourceRevision, sourceEvent: entry.sourceEvent,
    reversalOf: entry.reversalOf?.number ?? null, reversedBy: entry.reversal?.number ?? null, createdBy: users.get(entry.createdById) ?? null, createdAt: entry.createdAt.toISOString(),
    debitUsd: money(entry.lines.filter(line => line.side === 'DEBIT').reduce((sum, line) => sum.plus(line.amountUsd.toString()), new D(0))),
    lines: entry.lines.map(line => { const account = accounts.get(line.accountId)!; return {
      code: account.code, nameEn: account.nameEn, nameAr: account.nameAr, side: line.side, amountUsd: money(line.amountUsd), currency: line.currency,
      nativeAmount: line.nativeAmount.toFixed(line.currency === 'LBP' ? 0 : 2), exchangeRate: line.exchangeRate.toString(), branchId: line.branchId, description: line.description,
      customerId: line.customerId, supplierId: line.supplierId, staffUserId: line.staffUserId, cashBoxId: line.cashBoxId, productId: line.productId, location: line.location };
    }) }));
}

interface AccountTotals { accountId: string; opening: Dec; debit: Dec; credit: Dec }
/** `openingAsOpening`: the opening entry always counts as opening balance, even on the first day of the books. */
async function accountTotals(tx: Tx, filter: ReportFilter, openingAsOpening = false): Promise<AccountTotals[]> {
  const from = filter.from ? day(filter.from) : null, to = filter.to ? day(filter.to) : null;
  const rows = await tx.$queryRaw<Array<{ accountId: string; opening: string; debit: string; credit: string }>>`
    SELECT l."accountId",
      COALESCE(sum(CASE WHEN (${from}::date IS NOT NULL AND e."entryDate"<${from}::date) OR (${openingAsOpening} AND e.kind='OPENING') THEN (CASE l.side WHEN 'DEBIT' THEN l."amountUsd" ELSE -l."amountUsd" END) END),0)::text AS opening,
      COALESCE(sum(CASE WHEN (${from}::date IS NULL OR e."entryDate">=${from}::date) AND NOT (${openingAsOpening} AND e.kind='OPENING') AND l.side='DEBIT' THEN l."amountUsd" END),0)::text AS debit,
      COALESCE(sum(CASE WHEN (${from}::date IS NULL OR e."entryDate">=${from}::date) AND NOT (${openingAsOpening} AND e.kind='OPENING') AND l.side='CREDIT' THEN l."amountUsd" END),0)::text AS credit
    FROM journal_lines l JOIN journal_entries e ON e.id=l."entryId"
    WHERE (${to}::date IS NULL OR e."entryDate"<=${to}::date) AND (${filter.branchId ?? null}::uuid IS NULL OR l."branchId"=${filter.branchId ?? null}::uuid)
    GROUP BY 1`;
  return rows.map(row => ({ accountId: row.accountId, opening: new D(row.opening), debit: new D(row.debit), credit: new D(row.credit) }));
}

/** Trial balance in USD: opening, period debits and credits, closing, per account. */
export async function trialBalance(tx: Tx, filter: ReportFilter) {
  const [totals, accounts] = await Promise.all([accountTotals(tx, filter, true), accountMap(tx)]);
  const rows = totals.map(row => { const account = accounts.get(row.accountId)!; const closing = row.opening.plus(row.debit).minus(row.credit); return {
    accountId: row.accountId, code: account.code, nameEn: account.nameEn, nameAr: account.nameAr, accountClass: account.accountClass, nature: account.nature,
    openingDebit: money(row.opening.gt(0) ? row.opening : 0), openingCredit: money(row.opening.lt(0) ? row.opening.abs() : 0),
    debit: money(row.debit), credit: money(row.credit),
    closingDebit: money(closing.gt(0) ? closing : 0), closingCredit: money(closing.lt(0) ? closing.abs() : 0) };
  }).filter(row => [row.openingDebit, row.openingCredit, row.debit, row.credit].some(value => value !== '0.00')).sort((a, b) => a.code.localeCompare(b.code));
  const sum = (field: keyof typeof rows[number]) => money(rows.reduce((total, row) => total.plus(row[field] as string), new D(0)));
  const totalsRow = { openingDebit: sum('openingDebit'), openingCredit: sum('openingCredit'), debit: sum('debit'), credit: sum('credit'), closingDebit: sum('closingDebit'), closingCredit: sum('closingCredit') };
  return { ...filter, rows, totals: totalsRow,
    balanced: totalsRow.debit === totalsRow.credit && totalsRow.closingDebit === totalsRow.closingCredit && totalsRow.openingDebit === totalsRow.openingCredit };
}

/** Official profit and loss from classes 6 (expenses) and 7 (revenue). */
export async function profitAndLoss(tx: Tx, filter: ReportFilter) {
  const [totals, accounts] = await Promise.all([accountTotals(tx, { ...filter }), accountMap(tx)]);
  const revenue: Array<{ code: string; nameEn: string; nameAr: string; amountUsd: string }> = [], expenses: typeof revenue = [];
  let income = new D(0), cost = new D(0);
  for (const row of totals) {
    const account = accounts.get(row.accountId)!;
    if (account.accountClass === 7) { const value = row.credit.minus(row.debit); if (!value.eq(0)) { income = income.plus(value); revenue.push({ code: account.code, nameEn: account.nameEn, nameAr: account.nameAr, amountUsd: money(value) }); } }
    if (account.accountClass === 6) { const value = row.debit.minus(row.credit); if (!value.eq(0)) { cost = cost.plus(value); expenses.push({ code: account.code, nameEn: account.nameEn, nameAr: account.nameAr, amountUsd: money(value) }); } }
  }
  revenue.sort((a, b) => a.code.localeCompare(b.code)); expenses.sort((a, b) => a.code.localeCompare(b.code));
  return { ...filter, revenue, expenses, totalRevenueUsd: money(income), totalExpensesUsd: money(cost), netProfitUsd: money(income.minus(cost)), managementNote };
}

/** Balance sheet as of a date. The unclosed result of classes 6/7 is shown inside equity. */
export async function balanceSheet(tx: Tx, input: { asOf?: string; branchId?: string }) {
  const asOf = input.asOf ?? todayInBusinessTimezone();
  const [totals, accounts] = await Promise.all([accountTotals(tx, { to: asOf, branchId: input.branchId }), accountMap(tx)]);
  const sections = { assets: [] as Array<{ code: string; nameEn: string; nameAr: string; amountUsd: string }>, liabilities: [] as Array<{ code: string; nameEn: string; nameAr: string; amountUsd: string }>, equity: [] as Array<{ code: string; nameEn: string; nameAr: string; amountUsd: string }> };
  let assets = new D(0), liabilities = new D(0), equity = new D(0), result = new D(0);
  for (const row of totals) {
    const account = accounts.get(row.accountId)!, debit = row.debit.minus(row.credit);
    if (debit.eq(0)) continue;
    if (account.accountClass >= 6) { result = result.minus(debit); continue; }
    const item = { code: account.code, nameEn: account.nameEn, nameAr: account.nameAr };
    if (account.nature === 'ASSET') { assets = assets.plus(debit); sections.assets.push({ ...item, amountUsd: money(debit) }); }
    else if (account.nature === 'EQUITY') { equity = equity.minus(debit); sections.equity.push({ ...item, amountUsd: money(debit.negated()) }); }
    else { liabilities = liabilities.minus(debit); sections.liabilities.push({ ...item, amountUsd: money(debit.negated()) }); }
  }
  for (const list of Object.values(sections)) list.sort((a, b) => a.code.localeCompare(b.code));
  return { asOf, branchId: input.branchId ?? null, ...sections, resultUsd: money(result),
    totals: { assetsUsd: money(assets), liabilitiesUsd: money(liabilities), equityUsd: money(equity.plus(result)) },
    balanced: assets.eq(liabilities.plus(equity).plus(result)) };
}

/** One account's lines with a running USD balance (and native balance when one currency). */
export async function ledgerReport(tx: Tx, input: ReportFilter & { accountId: string; customerId?: string; supplierId?: string; cashBoxId?: string; staffUserId?: string; productId?: string; page?: number; pageSize?: number }) {
  const account = await tx.ledgerAccount.findUnique({ where: { id: input.accountId } });
  if (!account) throw accountingError('Choose an account', 'اختر حسابًا');
  const party = { ...(input.customerId ? { customerId: input.customerId } : {}), ...(input.supplierId ? { supplierId: input.supplierId } : {}), ...(input.cashBoxId ? { cashBoxId: input.cashBoxId } : {}),
    ...(input.staffUserId ? { staffUserId: input.staffUserId } : {}), ...(input.productId ? { productId: input.productId } : {}), ...(input.branchId ? { branchId: input.branchId } : {}) };
  const before = input.from ? await tx.journalLine.findMany({ where: { accountId: account.id, ...party, entry: { entryDate: { lt: day(input.from) } } }, select: { side: true, amountUsd: true, nativeAmount: true, currency: true } }) : [];
  const signed = (line: { side: string; amountUsd: Prisma.Decimal }) => new D(line.amountUsd.toString()).mul(line.side === 'DEBIT' ? 1 : -1);
  let running = before.reduce((sum, line) => sum.plus(signed(line)), new D(0));
  const openingUsd = running;
  const lines = await tx.journalLine.findMany({ where: { accountId: account.id, ...party, entry: { entryDate: { ...(input.from ? { gte: day(input.from) } : {}), ...(input.to ? { lte: day(input.to) } : {}) } } },
    select: { side: true, amountUsd: true, nativeAmount: true, currency: true, description: true, branchId: true,
      entry: { select: { id: true, number: true, entryDate: true, memo: true, kind: true, sourceType: true, sourceId: true } } }, orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { number: 'asc' } }, { position: 'asc' }] });
  const currencies = new Set([...before, ...lines].map(line => line.currency));
  const native = currencies.size === 1;
  let nativeRunning = native ? before.reduce((sum, line) => sum.plus(new D(line.nativeAmount.toString()).mul(line.side === 'DEBIT' ? 1 : -1)), new D(0)) : new D(0);
  const nativeOpening = nativeRunning;
  const rows = lines.map(line => {
    running = running.plus(signed(line));
    if (native) nativeRunning = nativeRunning.plus(new D(line.nativeAmount.toString()).mul(line.side === 'DEBIT' ? 1 : -1));
    return { entryId: line.entry.id, number: line.entry.number, entryDate: prismaDateToBusinessDate(line.entry.entryDate), memo: line.entry.memo, kind: line.entry.kind,
      sourceType: line.entry.sourceType, sourceId: line.entry.sourceId, description: line.description, side: line.side, amountUsd: money(line.amountUsd), currency: line.currency,
      nativeAmount: line.nativeAmount.toFixed(line.currency === 'LBP' ? 0 : 2), branchId: line.branchId, balanceUsd: money(running), balanceNative: native ? nativeRunning.toFixed(line.currency === 'LBP' ? 0 : 2) : null };
  });
  const page = input.page ?? 1, pageSize = input.pageSize ?? 200;
  return { account: { id: account.id, code: account.code, nameEn: account.nameEn, nameAr: account.nameAr }, ...input, openingUsd: money(openingUsd),
    openingNative: native ? nativeOpening.toFixed([...currencies][0] === 'LBP' ? 0 : 2) : null, currency: native ? [...currencies][0] ?? null : null,
    closingUsd: money(running), total: rows.length, page, pageSize, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
}

const partyAccounts = { CUSTOMER: ['411111', '419101', '419110'], SUPPLIER: ['401101'] } as const;
/** Customer or supplier statement from the ledger, per currency, debit = owed to the shop. */
export async function partyStatement(tx: Tx, input: { party: 'CUSTOMER' | 'SUPPLIER'; partyId: string; from?: string; to?: string; page?: number; pageSize?: number }) {
  const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: [...partyAccounts[input.party]] } } });
  const ids = accounts.map(row => row.id), byId = new Map(accounts.map(row => [row.id, row]));
  const party = input.party === 'CUSTOMER' ? { customerId: input.partyId } : { supplierId: input.partyId };
  const name = input.party === 'CUSTOMER' ? (await tx.customer.findUnique({ where: { id: input.partyId }, select: { name: true } }))?.name : (await tx.supplier.findUnique({ where: { id: input.partyId }, select: { name: true } }))?.name;
  if (!name) throw accountingError('Choose a customer or supplier', 'اختر زبونًا أو موردًا');
  const all = await tx.journalLine.findMany({ where: { accountId: { in: ids }, ...party, ...(input.to ? { entry: { entryDate: { lte: day(input.to) } } } : {}) },
    select: { accountId: true, side: true, currency: true, nativeAmount: true, amountUsd: true, description: true,
      entry: { select: { id: true, number: true, entryDate: true, memo: true, sourceType: true, sourceId: true } } }, orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { number: 'asc' } }, { position: 'asc' }] });
  const currencies = new Map<string, { opening: Dec; openingUsd: Dec; balance: Dec; balanceUsd: Dec; rows: unknown[] }>();
  for (const line of all) {
    const bucket = currencies.get(line.currency) ?? { opening: new D(0), openingUsd: new D(0), balance: new D(0), balanceUsd: new D(0), rows: [] };
    const sign = line.side === 'DEBIT' ? 1 : -1, native = new D(line.nativeAmount.toString()).mul(sign), usd = new D(line.amountUsd.toString()).mul(sign);
    bucket.balance = bucket.balance.plus(native); bucket.balanceUsd = bucket.balanceUsd.plus(usd);
    const entryDate = prismaDateToBusinessDate(line.entry.entryDate);
    if (input.from && entryDate < input.from) { bucket.opening = bucket.balance; bucket.openingUsd = bucket.balanceUsd; }
    else bucket.rows.push({ entryId: line.entry.id, number: line.entry.number, entryDate, memo: line.entry.memo, sourceType: line.entry.sourceType, sourceId: line.entry.sourceId,
      account: byId.get(line.accountId)!.code, description: line.description, debit: line.side === 'DEBIT' ? line.nativeAmount.toFixed(line.currency === 'LBP' ? 0 : 2) : null,
      credit: line.side === 'CREDIT' ? line.nativeAmount.toFixed(line.currency === 'LBP' ? 0 : 2) : null, amountUsd: money(line.amountUsd),
      balance: bucket.balance.toFixed(line.currency === 'LBP' ? 0 : 2) });
    currencies.set(line.currency, bucket);
  }
  // Each currency is paged on its own; balances are always those of the whole period. No page size means every row.
  const pageSize = input.pageSize, page = input.page ?? 1;
  const slice = (rows: unknown[]) => (pageSize ? rows.slice((page - 1) * pageSize, page * pageSize) : rows);
  return { party: input.party, partyId: input.partyId, name, from: input.from ?? null, to: input.to ?? null, page, pageSize: pageSize ?? null,
    currencies: [...currencies.entries()].map(([currency, bucket]) => ({ total: bucket.rows.length, currency, opening: bucket.opening.toFixed(currency === 'LBP' ? 0 : 2), openingUsd: money(bucket.openingUsd),
      closing: bucket.balance.toFixed(currency === 'LBP' ? 0 : 2), closingUsd: money(bucket.balanceUsd), rows: slice(bucket.rows) })) };
}

export const managementNote = {
  en: 'The official ledger P&L differs from the Phase 3B management P&L for known reasons: (1) timing: the ledger recognizes revenue once at sale confirmation or obligation date, and later changes to a closed month post in the next open month; the management report uses sale dates; (2) cost: the ledger uses saved stock-out costs only, while the management report can estimate cost from current product data when no saved fulfillment exists; (3) coverage: the ledger starts at the opening date, so earlier activity is inside opening balances; legacy prepaid deposits and imports are treated as liabilities or opening corrections, not sales; (4) classification: purchase price differences, stock gains and losses, write-offs, rounding and FX use their own accounts. Owner capital and withdrawals are outside profit in both.',
  ar: 'يختلف بيان الأرباح والخسائر الرسمي عن تقرير أرباح الإدارة (المرحلة 3ب) لأسباب معروفة: (1) التوقيت: يعترف الدفتر بالإيراد مرة واحدة عند تأكيد البيع أو تاريخ الالتزام، وأي تعديل على شهر مقفل يُرحّل في الشهر المفتوح التالي؛ أما تقرير الإدارة فيعتمد تاريخ البيع؛ (2) الكلفة: يستخدم الدفتر كلفة الإخراج المحفوظة فقط، بينما قد يقدّر تقرير الإدارة الكلفة من بيانات المنتج الحالية عند غياب تسليم محفوظ؛ (3) النطاق: يبدأ الدفتر من تاريخ القيد الافتتاحي فالنشاط السابق داخل الأرصدة الافتتاحية، وتُعامل دفعات الشراء المسبق القديمة والاستيرادات كالتزامات أو تصحيحات افتتاحية لا كمبيعات؛ (4) التصنيف: فروق أسعار الشراء وأرباح وخسائر المخزون والشطب والتقريب وفروق الصرف لها حساباتها الخاصة. رأس مال المالك وسحوباته خارج الربح في التقريرين.',
};

/* ------------------------------ reconciliation ------------------------------ */

interface RecRow { key: string; label: Record<string, string | null>; currency: string; operational: string; bridge: string; expected: string; ledger: string; difference: string }
function compare(rows: Map<string, { label: Record<string, string | null>; currency: string; operational: Dec; bridge: Dec; ledger: Dec }>): RecRow[] {
  return [...rows.entries()].map(([key, row]) => {
    const expected = row.operational.plus(row.bridge), places = row.currency === 'LBP' ? 0 : 2;
    return { key, label: row.label, currency: row.currency, operational: row.operational.toFixed(places), bridge: row.bridge.toFixed(places), expected: expected.toFixed(places),
      ledger: row.ledger.toFixed(places), difference: row.ledger.minus(expected).toFixed(places) };
  }).filter(row => [row.operational, row.bridge, row.ledger].some(value => !new D(value).eq(0))).sort((a, b) => a.key.localeCompare(b.key));
}
function bucket<T extends { operational: Dec; bridge: Dec; ledger: Dec }>(map: Map<string, T>, key: string, make: () => T) { const row = map.get(key) ?? make(); map.set(key, row); return row; }

async function issuedChequeBridge(tx: Tx) {
  return tx.$queryRaw<Array<{ supplierId: string; branchId: string; currency: string; amount: string; cheques: string[] }>>`
    SELECT s."supplierId", s."branchId", s.currency::text AS currency, sum(s.amount)::text AS amount, array_agg(c.number ORDER BY c.number) AS cheques
    FROM cheques c JOIN supplier_transactions s ON s.id=c."supplierTransactionId"
    WHERE c.direction::text='OUT' AND c.status::text='ISSUED' AND s.status::text='ACTIVE' GROUP BY 1,2,3`;
}
async function clearingBridge(tx: Tx) {
  return tx.$queryRaw<Array<{ boxId: string; amount: string; count: bigint }>>`
    SELECT c."walletBoxId" AS "boxId", sum(c.amount)::text AS amount, count(*) AS count FROM cheques c
    WHERE c.direction::text='IN' AND c.status::text='DEPOSITED' AND c."walletBoxId" IS NOT NULL GROUP BY 1`;
}

/**
 * Ledger control balances against the operational records, with the two approved
 * bridges shown: R2 (a cheque wallet's balance = cheques to collect + cheques in
 * clearing) and R3 (issued supplier cheques relieve the payable only at clearing).
 * Every difference must be zero.
 */
export async function reconciliation(tx: Tx) {
  const home = await homeBranch(tx);
  const [ledger, operational, boxes, issued, clearing] = await Promise.all([ledgerBalances(tx, home), operationalBalances(tx, home),
    tx.cashBox.findMany({ select: { id: true, name: true, kind: true, currency: true, branchId: true, balance: true } }), issuedChequeBridge(tx), clearingBridge(tx)]);
  const boxById = new Map(boxes.map(box => [box.id, box]));
  const families = { BOX: new Map(), CUSTOMER: new Map(), SUPPLIER: new Map(), STAFF: new Map(), INVENTORY: new Map(), GRNI: new Map() } as Record<string, Map<string, { label: Record<string, string | null>; currency: string; operational: Dec; bridge: Dec; ledger: Dec }>>;
  const r3 = new Map(issued.map(row => [`${row.supplierId}|${row.branchId}|${row.currency}`, new D(row.amount)]));
  const add = (source: BalanceMap, side: 'operational' | 'ledger') => {
    for (const row of source.values()) {
      const family = controlFamilies[row.code];
      const target = families[family];
      let key: string, label: Record<string, string | null>, amount = row.native, currency: string = row.currency;
      switch (family) {
        case 'BOX': key = `${row.cashBoxId}|${row.code}`; label = { account: row.code, cashBoxId: row.cashBoxId ?? null, box: boxById.get(row.cashBoxId ?? '')?.name ?? null, branchId: row.branchId }; break;
        case 'CUSTOMER': key = `${row.code}|${row.customerId}|${row.branchId}|${row.currency}`; label = { account: row.code, customerId: row.customerId ?? null, branchId: row.branchId }; break;
        case 'SUPPLIER': key = `${row.supplierId}|${row.branchId}|${row.currency}`; label = { account: row.code, supplierId: row.supplierId ?? null, branchId: row.branchId }; break;
        case 'STAFF': key = `${row.staffUserId}|${row.branchId}|${row.currency}`; label = { account: row.code, staffUserId: row.staffUserId ?? null, branchId: row.branchId }; break;
        // Inventory reconciles per product (R14); its branch/location split is attribution only.
        case 'INVENTORY': key = row.productId ?? 'allocation'; label = { account: row.code, productId: row.productId ?? null }; amount = row.usd; currency = 'USD'; break;
        default: key = row.branchId; label = { account: row.code, branchId: row.branchId }; amount = row.usd; currency = 'USD';
      }
      const entry = bucket(target, key, () => ({ label, currency, operational: new D(0), bridge: new D(0), ledger: new D(0) }));
      entry[side] = entry[side].plus(amount);
    }
  };
  add(operational, 'operational');
  add(ledger, 'ledger');
  // operationalBalances already books issued cheques the ledger's way; present the
  // supplier screen balance and the R3 bridge separately (credit sign = owed).
  for (const [key, amount] of r3) {
    const entry = bucket(families.SUPPLIER, key, () => ({ label: { account: '401101', supplierId: key.split('|')[0], branchId: key.split('|')[1] }, currency: key.split('|')[2], operational: new D(0), bridge: new D(0), ledger: new D(0) }));
    entry.operational = entry.operational.plus(amount);
    entry.bridge = entry.bridge.minus(amount);
  }
  const sections = Object.fromEntries(Object.entries(families).map(([family, rows]) => [family, compare(rows)])) as Record<string, RecRow[]>;
  // Names for the screen; ids stay for drill-down.
  const ids = (field: string) => [...new Set(Object.values(sections).flat().map(row => row.label[field]).filter((id): id is string => Boolean(id)))];
  const [customers, suppliers, staff, products, branches] = await Promise.all([
    tx.customer.findMany({ where: { id: { in: ids('customerId') } }, select: { id: true, name: true } }),
    tx.supplier.findMany({ where: { id: { in: ids('supplierId') } }, select: { id: true, name: true } }),
    tx.user.findMany({ where: { id: { in: ids('staffUserId') } }, select: { id: true, fullName: true } }),
    tx.product.findMany({ where: { id: { in: ids('productId') } }, select: { id: true, name: true } }),
    tx.branch.findMany({ select: { id: true, name: true } })]);
  const names = new Map<string, string>([...customers.map(row => [row.id, row.name] as const), ...suppliers.map(row => [row.id, row.name] as const),
    ...staff.map(row => [row.id, row.fullName] as const), ...products.map(row => [row.id, row.name] as const)]);
  const branchNames = new Map(branches.map(row => [row.id, row.name]));
  for (const row of Object.values(sections).flat()) {
    const id = row.label.customerId ?? row.label.supplierId ?? row.label.staffUserId ?? row.label.productId;
    row.label.name = row.label.box ?? (id ? names.get(id) ?? null : row.label.productId === null && row.label.account === '370001' ? 'Cent allocation / تخصيص السنتات' : null);
    if (row.label.branchId) row.label.branch = branchNames.get(row.label.branchId) ?? null;
  }
  const inventoryTotal = (source: BalanceMap) => source.values().filter((row: BalanceRow) => row.code === '370001').reduce((sum, row) => sum.plus(row.usd), new D(0));
  const differences = Object.values(sections).flat().filter(row => !new D(row.difference).eq(0));
  const wallets = clearing.map(row => { const box = boxById.get(row.boxId); const collect = ledger.values().filter(item => item.cashBoxId === row.boxId && ['540010', '540011'].includes(item.code)).reduce((sum, item) => sum.plus(item.native), new D(0));
    const inClearing = ledger.values().filter(item => item.cashBoxId === row.boxId && item.code === '540003').reduce((sum, item) => sum.plus(item.native), new D(0));
    const places = box?.currency === 'LBP' ? 0 : 2;
    return { cashBoxId: row.boxId, box: box?.name ?? null, currency: box?.currency ?? null, walletBalance: new D(box?.balance.toString() ?? '0').toFixed(places), chequesInClearing: new D(row.amount).toFixed(places), count: Number(row.count),
      ledgerToCollect: collect.toFixed(places), ledgerInClearing: inClearing.toFixed(places), holds: box ? collect.plus(inClearing).eq(box.balance.toString()) : false }; });
  return { asOf: todayInBusinessTimezone(), zero: differences.length === 0, differenceCount: differences.length, sections,
    inventory: { operationalUsd: money(inventoryTotal(operational)), ledgerUsd: money(inventoryTotal(ledger)) },
    bridges: { r2: wallets, r3: issued.map(row => ({ supplierId: row.supplierId, name: names.get(row.supplierId) ?? null, branchId: row.branchId, currency: row.currency, issuedNotCleared: new D(row.amount).toFixed(row.currency === 'LBP' ? 0 : 2), cheques: row.cheques })) },
    managementNote };
}

/* ------------------------------ source tracing ------------------------------ */

const tables = new Set<string>(sourceTables);
/**
 * Follows a journal entry back to its captured event, the raw saved changes it
 * covers, and whether those saved rows still exist; checks the entry lines are the
 * event's position (or the exact reversal of the prior one).
 */
export async function traceEntry(tx: Tx, entryId: string) {
  const entry = await tx.journalEntry.findUniqueOrThrow({ where: { id: entryId }, include: { lines: true, reversalOf: { include: { lines: true } } } });
  if (!entry.eventId) return { entryId, number: entry.number, kind: entry.kind, sourceType: entry.sourceType, sourceId: entry.sourceId, event: null, changes: [], linesMatch: entry.kind === 'MANUAL' || entry.kind === 'OPENING' || (entry.kind === 'REVERSAL' && entry.sourceType === 'MANUAL') };
  const event = await tx.accountingEvent.findUniqueOrThrow({ where: { id: entry.eventId } });
  const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
  const lines = entry.lines.map(line => ({ ...line, amountUsd: line.amountUsd.toString(), nativeAmount: line.nativeAmount.toString(), exchangeRate: line.exchangeRate.toString(), exactInventoryUsd: line.exactInventoryUsd?.toString() ?? null }) as unknown as ResolvedJournalLine);
  const flip = (rows: ResolvedJournalLine[]) => rows.map(row => ({ ...row, side: row.side === 'DEBIT' ? 'CREDIT' as const : 'DEBIT' as const }));
  const rounding = (rows: ResolvedJournalLine[]) => rows.filter(row => row.description !== 'rounding / تقريب');
  const expected = entry.kind === 'REVERSAL' ? flip((entry.reversalOf?.lines.map(line => ({ ...line, amountUsd: line.amountUsd.toString(), nativeAmount: line.nativeAmount.toString(), exchangeRate: line.exchangeRate.toString(), exactInventoryUsd: line.exactInventoryUsd?.toString() ?? null })) as unknown as ResolvedJournalLine[]) ?? snapshot.beforeLines) : snapshot.lines;
  const changes = await tx.$queryRaw<Array<{ id: string; sourceType: string; sourceId: string; operation: string }>>`
    SELECT c.id, c."sourceType", c."sourceId", c.operation FROM accounting_event_changes l JOIN accounting_source_changes c ON c.id=l."changeId" WHERE l."eventId"=${event.id}::uuid ORDER BY c.ordinal`;
  const traced = [];
  for (const change of changes) {
    if (!tables.has(change.sourceType)) { traced.push({ ...change, exists: null }); continue; }
    const rows = await tx.$queryRawUnsafe<Array<{ found: boolean }>>(`SELECT EXISTS(SELECT 1 FROM "${change.sourceType}" WHERE id::text=$1) AS found`, change.sourceId);
    traced.push({ ...change, exists: rows[0]?.found ?? false });
  }
  return { entryId, number: entry.number, kind: entry.kind, sourceType: entry.sourceType, sourceId: entry.sourceId,
    event: { id: event.id, sourceType: event.sourceType, sourceId: event.sourceId, sourceRevision: event.sourceRevision, businessDate: prismaDateToBusinessDate(event.businessDate), memo: snapshot.memo },
    changes: traced, linesMatch: samePosition(rounding(lines), rounding(expected as ResolvedJournalLine[])) };
}
