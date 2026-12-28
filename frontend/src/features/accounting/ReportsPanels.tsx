import { Fragment, useMemo, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pagination, Table, TablePanel } from '../../components/ui';
import type { Column } from '../../components/ui';
import { customersApi } from '../customers/api/customers.api';
import { suppliersApi } from '../suppliers/api/suppliers.api';
import { Field, fieldClass, State } from '../treasury/TreasuryUI';
import { accountingGet, useAccountingQuery } from './api';
import {
  AccountName, accountLabel, Amount, Empty, FilterBar, friendlyText, isZero, KindPill, LedgerTable, Loaded, Notice, PartFailed, Pill,
  PrintButton, PrintHeading, RangeFields, rangeText, Section, sourceName, useBackHere, useBranchNames, usePrintEvery, useRange,
  Verdict, type Account, type JournalEntryRow,
} from './ui';

const pager = (range: ReturnType<typeof useRange>, total: number) => (
  <Pagination currentPage={range.page} totalPages={Math.max(1, Math.ceil(total / range.pageSize))} onPageChange={page => range.set({ page: String(page) })}
    pageSize={range.pageSize} onPageSizeChange={size => range.set({ pageSize: String(size) })} />
);
function EntryLink({ id, number }: { id: string; number: string }) {
  return (
    <Link to={`/accounting/journal/${id}`} state={useBackHere()} className="whitespace-nowrap font-semibold tabular-nums text-brand-700 hover:underline">
      <bdi dir="ltr">{number}</bdi>
    </Link>
  );
}
const Count = ({ label, value }: { label: string; value: number }) => (
  <p className="text-sm text-slate-600"><span>{label}</span> <bdi dir="ltr" className="font-semibold tabular-nums text-slate-900">{value}</bdi></p>
);

interface Journal { total: number; page: number; pageSize: number; entries: JournalEntryRow[] }
export function JournalPanel() {
  const range = useRange(), branches = useBranchNames(), here = useBackHere();
  const params = { from: range.from, to: range.to, branchId: range.branchId || undefined };
  const journal = useAccountingQuery<Journal>('reports/journal', { ...params, page: range.page, pageSize: range.pageSize }, !range.backwards);
  const all = usePrintEvery(async () => {
    const entries: JournalEntryRow[] = [];
    for (let page = 1, total = 1; entries.length < total; page += 1) {
      const next = await accountingGet<Journal>('reports/journal', { ...params, page, pageSize: 500 });
      entries.push(...next.entries); total = next.total;
      if (!next.entries.length) break;
    }
    return entries;
  });
  const state = useBackState();
  return (
    <Section title="Journal / دفتر اليومية" subtitle="Every posted entry in date order. Posted entries never change; corrections appear as reversals. / كل القيود المرحّلة بترتيب التاريخ. لا تتغير القيود المرحّلة؛ التصحيحات تظهر كقيود عكسية."
      action={<PrintButton onClick={all.print} failed={all.failed} />}>
      <PrintHeading title="Journal / دفتر اليومية" range={rangeText(range, branches.name.get(range.branchId))} />
      {state.posted && (
        <Verdict ok><span>Posted / تم الترحيل</span><Link to={`/accounting/journal/${state.posted.id}`} state={here} className="underline"><bdi dir="ltr">{state.posted.number}</bdi></Link></Verdict>
      )}
      <FilterBar><RangeFields range={range} /></FilterBar>
      {!range.backwards && (
        <Loaded query={journal}>{data => data.total === 0 ? <Empty>No entries for these dates and branch. Change the filters. / لا قيود لهذه الفلاتر.</Empty> : (
          <>
            <Count label="Entries / القيود" value={data.total} />
            <LedgerTable>
              <thead><tr><th>Account / الحساب</th><th>Description / البيان</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Original / الأصلي</th></tr></thead>
              <tbody>{(all.rows ?? data.entries).map(entry => (
                <Fragment key={entry.id}>
                  <tr className="bg-slate-50/80 [&>td]:border-t [&>td]:border-slate-200">
                    <td colSpan={5}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <EntryLink id={entry.id} number={entry.number} />
                        <bdi dir="ltr" className="tabular-nums text-slate-600">{entry.entryDate}</bdi>
                        <KindPill kind={entry.kind} />
                        <bdi dir="auto" className="user-text min-w-0 text-slate-800">{friendlyText(entry.memo)}</bdi>
                        {entry.reversalOf && <span className="text-xs text-slate-500"><span>reverses / يعكس</span> <bdi dir="ltr">{entry.reversalOf}</bdi></span>}
                        {entry.reversedBy && <span className="text-xs text-slate-500"><span>reversed by / معكوس بـ</span> <bdi dir="ltr">{entry.reversedBy}</bdi></span>}
                        <span className="ms-auto text-xs text-slate-500"><span>{sourceName(entry.sourceType)}</span> <bdi>{entry.createdBy ?? ''}</bdi></span>
                        {entry.kind === 'MANUAL' && !entry.reversedBy && (
                          <Link to={`/accounting/journal/${entry.id}/reverse`} state={here} className="text-sm font-semibold text-red-700 hover:underline print:hidden">Reverse / عكس</Link>
                        )}
                      </div>
                    </td>
                  </tr>
                  {entry.lines.map((line, index) => (
                    <tr key={index}>
                      <td className={line.side === 'CREDIT' ? '!ps-8' : ''}><AccountName {...line} /></td>
                      <td className="user-text text-slate-600"><bdi dir="auto">{friendlyText(line.description)}</bdi></td>
                      <td className="num">{line.side === 'DEBIT' && <Amount value={line.amountUsd} showZero />}</td>
                      <td className="num">{line.side === 'CREDIT' && <Amount value={line.amountUsd} showZero />}</td>
                      <td className="num text-slate-500">{line.currency !== 'USD' && <Amount value={line.nativeAmount} currency={line.currency} />}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}</tbody>
            </LedgerTable>
            {pager(range, data.total)}
          </>
        )}</Loaded>
      )}
    </Section>
  );
}
/** What a finished form handed back to the list. */
function useBackState() {
  return (useLocation().state ?? {}) as { posted?: { id: string; number: string } };
}

interface LedgerRow { entryId: string; number: string; entryDate: string; memo: string; description: string; side: string; amountUsd: string; currency: string; nativeAmount: string; balanceUsd: string; balanceNative: string | null }
interface LedgerData { account: { code: string; nameEn: string; nameAr: string }; openingUsd: string; openingNative: string | null; currency: string | null; closingUsd: string; total: number; rows: LedgerRow[] }
const Figure = ({ label, children }: { label: string; children: ReactNode }) => (
  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"><span className="block text-xs text-slate-500">{label}</span><span className="font-semibold">{children}</span></p>
);
export function LedgerPanel() {
  const range = useRange(), branches = useBranchNames();
  const accountId = range.params.get('account') ?? '';
  const accounts = useAccountingQuery<Account[]>('accounts');
  const params = { accountId, from: range.from, to: range.to, branchId: range.branchId || undefined };
  const ready = Boolean(accountId) && !range.backwards;
  const ledger = useAccountingQuery<LedgerData>('reports/ledger', { ...params, page: range.page, pageSize: range.pageSize }, ready);
  const all = usePrintEvery(async () => {
    const rows: LedgerRow[] = [];
    for (let page = 1, total = 1; rows.length < total; page += 1) {
      const next = await accountingGet<LedgerData>('reports/ledger', { ...params, page, pageSize: 500 });
      rows.push(...next.rows); total = next.total;
      if (!next.rows.length) break;
    }
    return rows;
  });
  const postable = (accounts.data ?? []).filter(account => account.isPostable);
  const native = ledger.data?.currency && ledger.data.currency !== 'USD' ? ledger.data.currency : null;
  const note = (row: LedgerRow) => <span className="user-text block"><bdi dir="auto">{friendlyText(row.description)}</bdi></span>;
  const columns: Column<LedgerRow>[] = [
    { header: 'Date / التاريخ', accessor: row => <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{row.entryDate}</bdi> },
    { header: 'Entry / القيد', accessor: row => <EntryLink id={row.entryId} number={row.number} /> },
    { header: 'Description / البيان', accessor: note },
    { header: 'Debit / مدين', align: 'end', accessor: row => row.side === 'DEBIT' ? <Amount value={row.amountUsd} showZero /> : null },
    { header: 'Credit / دائن', align: 'end', accessor: row => row.side === 'CREDIT' ? <Amount value={row.amountUsd} showZero /> : null },
    { header: 'Balance / الرصيد', align: 'end', accessor: row => <span className="font-semibold"><Amount value={row.balanceUsd} showZero />{native && <span className="block text-xs font-normal"><Amount value={row.balanceNative} currency={native} showZero /></span>}</span> },
  ];
  return (
    <Section title="General ledger / دفتر الأستاذ" subtitle="One account's movements with a running balance. / حركات حساب واحد مع الرصيد الجاري." action={<PrintButton onClick={ready ? all.print : undefined} failed={all.failed} />}>
      <PrintHeading title={`Ledger / الأستاذ — ${ledger.data ? accountLabel(ledger.data.account) : ''}`} range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar>
        <div className="w-full max-w-md">
          <Field label="Account / الحساب">
            <select className={fieldClass} value={accountId} onChange={event => range.set({ account: event.target.value })}>
              <option value="">Choose an account / اختر حسابًا</option>{postable.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
            </select>
          </Field>
        </div>
        <RangeFields range={range} />
        {accounts.isError && <PartFailed what="The account list could not be loaded. / تعذّر تحميل قائمة الحسابات." retry={() => void accounts.refetch()} />}
      </FilterBar>
      {!accountId ? <Notice tone="info">Choose an account to see its movements. / اختر حسابًا لعرض حركاته.</Notice> : !range.backwards && (
        <Loaded query={ledger}>{data => (
          <>
            <h3 className="hidden text-sm font-semibold print:block"><AccountName {...data.account} /></h3>
            <div className="flex flex-wrap gap-3">
              <Figure label="Opening balance / الرصيد الافتتاحي"><Amount value={data.openingUsd} showZero />{native && <span className="ms-3"><Amount value={data.openingNative} currency={native} showZero /></span>}</Figure>
              <Figure label="Closing balance / الرصيد الختامي"><Amount value={data.closingUsd} showZero /></Figure>
            </div>
            <TablePanel footer={pager(range, data.total)}>
              <Table framed={false} data={all.rows ?? data.rows} columns={columns} keyExtractor={row => `${row.entryId}${row.balanceUsd}${row.side}${row.amountUsd}${row.description}`}
                emptyState={<Empty>No movements in these dates. / لا حركات في هذه الفترة.</Empty>} />
            </TablePanel>
          </>
        )}</Loaded>
      )}
    </Section>
  );
}

interface TrialRow { accountId: string; code: string; nameEn: string; nameAr: string; openingDebit: string; openingCredit: string; debit: string; credit: string; closingDebit: string; closingCredit: string }
const trialFields = ['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit'] as const;
export function TrialBalancePanel() {
  const range = useRange(), branches = useBranchNames();
  const tb = useAccountingQuery<{ rows: TrialRow[]; totals: Omit<TrialRow, 'accountId' | 'code' | 'nameEn' | 'nameAr'>; balanced: boolean }>(
    'reports/trial-balance', { from: range.from, to: range.to, branchId: range.branchId || undefined }, !range.backwards);
  const drill = (accountId: string) => `/accounting/ledger?${new URLSearchParams({ account: accountId, from: range.from, to: range.to, ...(range.branchId ? { branch: range.branchId } : {}) })}`;
  return (
    <Section title="Trial balance / ميزان المراجعة" subtitle="Totals in USD. A single branch can show an imbalance only through transfers between branches. / المجاميع بالدولار. قد يظهر فرع واحد غير متوازن بسبب التحويلات بين الفروع." action={<PrintButton />}>
      <PrintHeading title="Trial balance / ميزان المراجعة" range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} /></FilterBar>
      {!range.backwards && (
        <Loaded query={tb}>{data => data.rows.length === 0 ? <Empty>No balances for these dates and branch. / لا أرصدة لهذه الفلاتر.</Empty> : (
          <>
            <Verdict ok={data.balanced}>{data.balanced ? 'Debits equal credits. / المدين يساوي الدائن.' : 'Debits and credits differ for this selection. / المدين لا يساوي الدائن لهذا الاختيار.'}</Verdict>
            <LedgerTable>
              <thead>
                <tr><th rowSpan={2}>Account / الحساب</th><th colSpan={2} className="!text-center">Opening / افتتاحي</th><th colSpan={2} className="!text-center">Period / الفترة</th><th colSpan={2} className="!text-center">Closing / ختامي</th></tr>
                <tr className="[&>th]:!top-8">{['a', 'b', 'c'].map(key => <Fragment key={key}><th className="num">Debit<span dir="rtl" className="block font-normal">مدين</span></th><th className="num">Credit<span dir="rtl" className="block font-normal">دائن</span></th></Fragment>)}</tr>
              </thead>
              <tbody>{data.rows.map(row => (
                <Fragment key={row.accountId}>
                  {/* The name has its own line, so it is never squeezed into a tall column. */}
                  <tr><td colSpan={7} className="!border-b-0 !pb-0"><Link to={drill(row.accountId)} className="hover:underline"><AccountName {...row} /></Link></td></tr>
                  <tr><td />{trialFields.map(field => <td key={field} className="num"><Amount value={row[field]} /></td>)}</tr>
                </Fragment>
              ))}</tbody>
              <tfoot><tr><td>Total / المجموع</td>{trialFields.map(field => <td key={field} className="num"><Amount value={data.totals[field]} showZero /></td>)}</tr></tfoot>
            </LedgerTable>
          </>
        )}</Loaded>
      )}
    </Section>
  );
}

interface Line { code: string; nameEn: string; nameAr: string; amountUsd: string }
export function ProfitLossPanel() {
  const range = useRange(), branches = useBranchNames();
  const pl = useAccountingQuery<{ revenue: Line[]; expenses: Line[]; totalRevenueUsd: string; totalExpensesUsd: string; netProfitUsd: string; managementNote: { en: string; ar: string } }>(
    'reports/profit-and-loss', { from: range.from, to: range.to, branchId: range.branchId || undefined }, !range.backwards);
  return (
    <Section title="Profit and loss / الأرباح والخسائر" subtitle="Official result from the ledger. / النتيجة الرسمية من الدفاتر." action={<PrintButton />}>
      <PrintHeading title="Profit and loss / الأرباح والخسائر" range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} /></FilterBar>
      {!range.backwards && (
        <Loaded query={pl}>{data => (
          <>
            {data.revenue.length + data.expenses.length === 0 && <Notice tone="info">No revenue or expenses for these dates. / لا إيرادات أو مصاريف في هذه الفترة.</Notice>}
            <Statement groups={[{ title: 'Revenue / الإيرادات', total: 'Total revenue / مجموع الإيرادات', rows: data.revenue, amount: data.totalRevenueUsd }, { title: 'Expenses / المصاريف', total: 'Total expenses / مجموع المصاريف', rows: data.expenses, amount: data.totalExpensesUsd }]}
              result={{ label: Number(data.netProfitUsd) >= 0 ? 'Net profit / صافي الربح' : 'Net loss / صافي الخسارة', value: data.netProfitUsd, good: Number(data.netProfitUsd) >= 0 }} />
            <ManagementNote note={data.managementNote} />
          </>
        )}</Loaded>
      )}
    </Section>
  );
}

export function BalanceSheetPanel() {
  const range = useRange(), branches = useBranchNames();
  const bs = useAccountingQuery<{ assets: Line[]; liabilities: Line[]; equity: Line[]; resultUsd: string; totals: { assetsUsd: string; liabilitiesUsd: string; equityUsd: string }; balanced: boolean }>(
    'reports/balance-sheet', { asOf: range.to, branchId: range.branchId || undefined });
  return (
    <Section title="Balance sheet / الميزانية العمومية" subtitle="The year's result is shown inside equity until it is closed to retained earnings. / تظهر نتيجة السنة ضمن حقوق الملكية حتى تُقفل في الأرباح المحتجزة." action={<PrintButton />}>
      <PrintHeading title="Balance sheet / الميزانية العمومية" range={rangeText({ to: range.to }, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} single /></FilterBar>
      <Loaded query={bs}>{data => (
        <>
          <Verdict ok={data.balanced}>{data.balanced ? 'Assets equal liabilities plus equity. / الأصول تساوي الالتزامات وحقوق الملكية.' : 'Assets do not equal liabilities plus equity for this selection. / الأصول لا تساوي الالتزامات وحقوق الملكية.'}</Verdict>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <Statement groups={[{ title: 'Assets / الأصول', total: 'Total assets / مجموع الأصول', rows: data.assets, amount: data.totals.assetsUsd }]} />
            <Statement groups={[{ title: 'Liabilities / الالتزامات', total: 'Total liabilities / مجموع الالتزامات', rows: data.liabilities, amount: data.totals.liabilitiesUsd },
              { title: 'Equity / حقوق الملكية', total: 'Total equity / مجموع حقوق الملكية', rows: [...data.equity, { code: '—', nameEn: 'Result not yet closed', nameAr: 'نتيجة غير مقفلة', amountUsd: data.resultUsd }], amount: data.totals.equityUsd }]} />
          </div>
        </>
      )}</Loaded>
    </Section>
  );
}

function Statement({ groups, result }: { groups: Array<{ title: string; total: string; rows: Line[]; amount: string }>; result?: { label: string; value: string; good: boolean } }) {
  return (
    <LedgerTable>
      <tbody>
        {groups.map(group => (
          <Fragment key={group.title}>
            <tr><td colSpan={2} className="!border-b-slate-300 !pt-4 text-sm font-semibold text-brand-800">{group.title}</td></tr>
            {group.rows.length === 0 && <tr><td colSpan={2} className="text-slate-400">—</td></tr>}
            {group.rows.map(row => (
              <tr key={`${row.code}-${row.nameEn}`}><td className="!ps-6"><AccountName {...row} /></td><td className="num"><Amount value={row.amountUsd} showZero /></td></tr>
            ))}
            <tr className="font-semibold"><td>{group.total}</td><td className="num border-t border-slate-300"><Amount value={group.amount} showZero /></td></tr>
          </Fragment>
        ))}
      </tbody>
      {result && <tfoot><tr><td className="text-base">{result.label}</td><td className="num text-base"><Amount value={result.value} showZero tone={result.good ? 'in' : 'problem'} /></td></tr></tfoot>}
    </LedgerTable>
  );
}

function ManagementNote({ note }: { note: { en: string; ar: string } }) {
  return (
    <details className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700 print:open:block" open>
      <summary className="cursor-pointer font-semibold text-slate-800">Why this differs from the management profit report / لماذا يختلف عن تقرير أرباح الإدارة</summary>
      <p className="mt-2 max-w-4xl">{note.en}</p>
      <p dir="rtl" className="mt-2 max-w-4xl">{note.ar}</p>
    </details>
  );
}

interface PartyRow { entryId: string; number: string; entryDate: string; memo: string; account: string; description: string; debit: string | null; credit: string | null; balance: string }
interface Bucket { currency: string; opening: string; closing: string; total: number; rows: PartyRow[] }
interface StatementData { name: string; currencies: Bucket[] }
export function StatementsPanel() {
  const range = useRange();
  const party = range.params.get('party') === 'supplier' ? 'supplier' : 'customer';
  const partyId = range.params.get('partyId') ?? '';
  const search = range.params.get('q') ?? '';
  const options = useQuery({
    // Customer search follows the chosen branch, so its cache does too.
    queryKey: ['customers', 'accounting-party-search', party, search],
    queryFn: async () => party === 'customer'
      ? (await customersApi.getCustomers({ search, limit: 20 })).data.map(row => ({ id: row.id, name: row.name }))
      : (await suppliersApi.list({ search, pageSize: 20 })).items.map(row => ({ id: row.id, name: row.name })),
    enabled: search.trim().length >= 2,
  });
  const params = { from: range.from, to: range.to };
  const path = `reports/statements/${party}/${partyId}`;
  const ready = Boolean(partyId) && !range.backwards;
  const statement = useAccountingQuery<StatementData>(path, { ...params, page: range.page, pageSize: range.pageSize }, ready);
  const all = usePrintEvery(async () => {
    const whole = await accountingGet<StatementData>(path, { ...params, pageSize: 500 });
    for (let page = 2; whole.currencies.some(bucket => bucket.rows.length < bucket.total); page += 1) {
      const next = await accountingGet<StatementData>(path, { ...params, page, pageSize: 500 });
      for (const bucket of whole.currencies) bucket.rows.push(...(next.currencies.find(item => item.currency === bucket.currency)?.rows ?? []));
      if (!next.currencies.some(bucket => bucket.rows.length)) break;
    }
    return [whole];
  });
  const data = all.rows?.[0] ?? statement.data;
  const found = options.data ?? [];
  const chosenMissing = partyId && !found.some(row => row.id === partyId);
  const columns = (currency: string): Column<PartyRow>[] => [
    { header: 'Date / التاريخ', accessor: row => <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{row.entryDate}</bdi> },
    { header: 'Entry / القيد', accessor: row => <EntryLink id={row.entryId} number={row.number} /> },
    { header: 'Description / البيان', accessor: row => <span className="user-text block"><bdi dir="auto">{friendlyText(row.memo)}</bdi><bdi dir="ltr" className="block text-xs text-slate-500">{row.account}</bdi></span> },
    { header: 'Debit / مدين', align: 'end', accessor: row => <Amount value={row.debit} currency={currency} /> },
    { header: 'Credit / دائن', align: 'end', accessor: row => <Amount value={row.credit} currency={currency} /> },
    { header: 'Balance / الرصيد', align: 'end', accessor: row => <span className="font-semibold"><Amount value={row.balance} currency={currency} showZero /></span> },
  ];
  return (
    <Section title="Statements / كشوف الحساب" subtitle="Customer and supplier balances as the ledger holds them, per currency. A positive balance is owed to the shop. / أرصدة الزبائن والموردين كما في الدفاتر، لكل عملة. الرصيد الموجب مستحق للمحل."
      action={<PrintButton onClick={ready ? all.print : undefined} failed={all.failed} />}>
      <PrintHeading title={`Statement / كشف حساب — ${statement.data?.name ?? ''}`} range={rangeText(range)} />
      <FilterBar>
        <Field label="Type / النوع"><select className={fieldClass} value={party} onChange={event => range.set({ party: event.target.value, partyId: '' })}><option value="customer">Customer / زبون</option><option value="supplier">Supplier / مورد</option></select></Field>
        <Field label="Name or phone / الاسم أو الهاتف"><input className={fieldClass} dir="auto" value={search} onChange={event => range.set({ q: event.target.value })} /></Field>
        <Field label="Choose / اختر"><select className={fieldClass} value={partyId} onChange={event => range.set({ partyId: event.target.value })}>
          <option value="">{search.trim().length < 2 ? '2+ letters / حرفان' : options.isFetching ? 'Searching… / جارٍ البحث' : found.length ? 'Choose / اختر' : 'Nobody found / لا نتائج'}</option>
          {chosenMissing && <option value={partyId}>{statement.data?.name ?? '…'}</option>}
          {found.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        <RangeFields range={range} branch={false} />
        {options.isError && <PartFailed what="The search failed. / فشل البحث." retry={() => void options.refetch()} />}
      </FilterBar>
      {!partyId ? <Notice tone="info">Search and choose a customer or supplier. / ابحث واختر زبونًا أو موردًا.</Notice> : !range.backwards && (
        <Loaded query={statement}>{() => !data ? <State kind="loading" /> : data.currencies.length === 0 ? <Empty>No movements in the books for this name. / لا حركات في الدفاتر لهذا الاسم.</Empty> : (
          <>
            {data.currencies.map(bucket => (
              <div key={bucket.currency} className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-800"><bdi className="user-text">{data.name}</bdi> <Pill tone="quiet">{bucket.currency}</Pill></h3>
                <div className="flex flex-wrap gap-3">
                  <Figure label="Opening balance / الرصيد الافتتاحي"><Amount value={bucket.opening} currency={bucket.currency} showZero /></Figure>
                  <Figure label="Closing balance / الرصيد الختامي"><Amount value={bucket.closing} currency={bucket.currency} showZero /></Figure>
                </div>
                <TablePanel>
                  <Table framed={false} data={bucket.rows} columns={columns(bucket.currency)} keyExtractor={row => `${row.entryId}${row.account}${row.balance}${row.description}`}
                    emptyState={<Empty>No movements on this page. / لا حركات في هذه الصفحة.</Empty>} />
                </TablePanel>
              </div>
            ))}
            {pager(range, Math.max(...data.currencies.map(bucket => bucket.total)))}
          </>
        )}</Loaded>
      )}
    </Section>
  );
}

interface RecRow { key: string; label: Record<string, string | null>; currency: string; operational: string; bridge: string; expected: string; ledger: string; difference: string }
interface Rec { asOf: string; zero: boolean; differenceCount: number; sections: Record<string, RecRow[]>; inventory: { operationalUsd: string; ledgerUsd: string };
  bridges: { r2: Array<{ cashBoxId: string; box: string | null; currency: string | null; walletBalance: string; chequesInClearing: string; count: number; ledgerToCollect: string; ledgerInClearing: string; holds: boolean }>;
    r3: Array<{ supplierId: string; name: string | null; currency: string; issuedNotCleared: string; cheques: string[] }> }; managementNote: { en: string; ar: string } }
const families: Array<[string, string, string]> = [
  ['BOX', 'Cash, bank and cheques / النقد والمصرف والشيكات', 'Box balance / رصيد الصندوق'],
  ['CUSTOMER', 'Customers / الزبائن', 'Customer records / سجلات الزبائن'],
  ['SUPPLIER', 'Suppliers / الموردون', 'Supplier screen / شاشة المورد'],
  ['STAFF', 'Staff / الموظفون', 'Shortages / النواقص'],
  ['INVENTORY', 'Stock (per product) / المخزون (لكل منتج)', 'Saved stock value / قيمة المخزون'],
  ['GRNI', 'Goods received, not billed / بضائع مستلمة غير مفوترة', 'Receipts and bills / الاستلامات والفواتير'],
];

export function ReconciliationPanel() {
  const range = useRange();
  const rec = useAccountingQuery<Rec>('reconciliation');
  const only = range.params.get('diff') === '1';
  const counts = useMemo(() => Object.fromEntries(Object.entries(rec.data?.sections ?? {}).map(([family, rows]) => [family, rows.filter(row => !isZero(row.difference)).length])), [rec.data]);
  return (
    <div className="space-y-4">
      <Section title="Reconciliation / المطابقة" subtitle="Ledger control accounts against the shop's own records. Every difference must be zero; the two approved bridges are shown, not hidden. / حسابات الرقابة في الدفاتر مقابل سجلات المحل. يجب أن يكون كل فرق صفرًا، والجسران المعتمدان ظاهران."
        action={<><label className="inline-flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="size-4 accent-brand-600" checked={only} onChange={event => range.set({ diff: event.target.checked ? '1' : '' })} /> Differences only / الفروق فقط</label><PrintButton /></>}>
        <PrintHeading title="Reconciliation / المطابقة" range={rec.data?.asOf} />
        <Loaded query={rec}>{data => (
          <>
            <Verdict ok={data.zero}>{data.zero ? 'Zero differences. The ledger matches every record. / لا فروق. الدفاتر تطابق كل السجلات.' : <><span>Differences to explain / فروق تحتاج تفسيرًا</span><bdi dir="ltr">{data.differenceCount}</bdi></>}</Verdict>
            {families.map(([family, title, source]) => {
              const rows = (data.sections[family] ?? []).filter(row => !only || !isZero(row.difference));
              if (!rows.length) return null;
              return (
                <div key={family} className="space-y-2">
                  <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">{title} {counts[family] ? <Pill tone="problem">{counts[family]}</Pill> : <Pill tone="done">0</Pill>}</h3>
                  <LedgerTable>
                    <thead><tr><th className="num">{source}</th><th className="num">Bridge / الجسر</th><th className="num">Expected / المتوقع</th><th className="num">Ledger / الدفاتر</th><th className="num">Difference / الفرق</th></tr></thead>
                    <tbody>{rows.map(row => (
                      <Fragment key={row.key}>
                        {/* The name has its own line, so long names never squeeze the figures. */}
                        <tr><td colSpan={5} className="!border-b-0 !pb-0"><bdi dir="auto" className="user-text font-medium">{row.label.name ?? '—'}</bdi> <bdi dir="ltr" className="text-xs tabular-nums text-slate-500">{row.label.account}</bdi> {row.label.branch && <span className="text-xs text-slate-500">{row.label.branch}</span>}</td></tr>
                        <tr>
                          <td className="num"><Amount value={row.operational} currency={row.currency} showZero /></td>
                          <td className="num"><Amount value={row.bridge} currency={row.currency} /></td>
                          <td className="num"><Amount value={row.expected} currency={row.currency} showZero /></td>
                          <td className="num"><Amount value={row.ledger} currency={row.currency} showZero /></td>
                          <td className="num">{isZero(row.difference) ? <span className="font-semibold text-emerald-700">0</span> : <Amount value={row.difference} currency={row.currency} tone="problem" />}</td>
                        </tr>
                      </Fragment>
                    ))}</tbody>
                  </LedgerTable>
                </div>
              );
            })}
            {only && data.zero && <Empty>There are no differences to show. / لا فروق لعرضها.</Empty>}
            <p className="flex flex-wrap gap-x-4 text-xs text-slate-600">
              <span><span>Stock total in the records / مجموع المخزون في السجلات</span> <Amount value={data.inventory.operationalUsd} showZero /></span>
              <span><span>In the ledger / في الدفاتر</span> <Amount value={data.inventory.ledgerUsd} showZero /></span>
              <span>Stock reconciles per product; the branch split is attribution only. / المخزون يُطابق لكل منتج؛ توزيع الفروع للإسناد فقط.</span>
            </p>
          </>
        )}</Loaded>
      </Section>
      {rec.data && (
        <>
          <Section title="Cheque wallets (R2) / محافظ الشيكات" subtitle="A wallet's balance = cheques still to collect + deposited cheques waiting to clear. / رصيد المحفظة = شيكات للتحصيل + شيكات مودعة بانتظار الصرف.">
            {rec.data.bridges.r2.length === 0 ? <Notice tone="info">No deposited cheques waiting to clear. / لا شيكات مودعة بانتظار الصرف.</Notice> : (
              <LedgerTable>
                <thead><tr><th>Wallet / المحفظة</th><th className="num">Balance / الرصيد</th><th className="num">To collect / للتحصيل</th><th className="num">In clearing / قيد الصرف</th><th>Holds / يتطابق</th></tr></thead>
                <tbody>{rec.data.bridges.r2.map(row => (
                  <tr key={row.cashBoxId}><td><bdi className="user-text">{row.box}</bdi> <Pill tone="quiet">{row.count}</Pill></td>
                    <td className="num"><Amount value={row.walletBalance} currency={row.currency ?? 'USD'} showZero /></td><td className="num"><Amount value={row.ledgerToCollect} currency={row.currency ?? 'USD'} showZero /></td>
                    <td className="num"><Amount value={row.ledgerInClearing} currency={row.currency ?? 'USD'} showZero /></td><td>{row.holds ? <Pill tone="done">Yes / نعم</Pill> : <Pill tone="problem">No / لا</Pill>}</td></tr>
                ))}</tbody>
              </LedgerTable>
            )}
          </Section>
          <Section title="Issued supplier cheques (R3) / شيكات الموردين المحرّرة" subtitle="The supplier screen counts these as paid; the ledger relieves the payable only when the cheque clears. / شاشة المورد تعتبرها مدفوعة؛ الدفاتر تخفّض الذمة عند صرف الشيك فقط.">
            {rec.data.bridges.r3.length === 0 ? <Notice tone="info">No issued cheques waiting to clear. / لا شيكات محرّرة بانتظار الصرف.</Notice> : (
              <LedgerTable>
                <thead><tr><th>Supplier / المورد</th><th className="num">Not cleared / غير مصروف</th><th>Cheques / الشيكات</th></tr></thead>
                <tbody>{rec.data.bridges.r3.map(row => (
                  <tr key={`${row.supplierId}-${row.currency}`}><td><bdi dir="auto" className="user-text">{row.name ?? '—'}</bdi></td><td className="num"><Amount value={row.issuedNotCleared} currency={row.currency} showZero /></td><td className="text-xs tabular-nums text-slate-600"><bdi dir="ltr" className="user-text">{row.cheques.join(', ')}</bdi></td></tr>
                ))}</tbody>
              </LedgerTable>
            )}
          </Section>
          <ManagementNote note={rec.data.managementNote} />
        </>
      )}
    </div>
  );
}
