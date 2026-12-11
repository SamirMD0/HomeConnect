import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { branchesApi } from '../branches/branches';
import { customersApi } from '../customers/api/customers.api';
import { suppliersApi } from '../suppliers/api/suppliers.api';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { useAccountingQuery } from './api';
import { ReverseManualButton } from './PeriodsPanel';
import { accountLabel, Amount, Field, FilterBar, friendlyText, inputClass, isZero, LedgerTable, Notice, Pill, PrintButton, PrintHeading, QueryState, Section, sourceName, Verdict, type Account } from './ui';

const monthStart = () => `${todayAsBusinessDate().slice(0, 7)}-01`;
function useRange() {
  const [from, setFrom] = useState(monthStart()), [to, setTo] = useState(todayAsBusinessDate()), [branchId, setBranchId] = useState('');
  return { from, to, branchId, setFrom, setTo, setBranchId };
}
function useBranches() {
  const branches = useQuery({ queryKey: ['accounting', 'branches'], queryFn: branchesApi.list });
  return { list: branches.data ?? [], name: new Map((branches.data ?? []).map(branch => [branch.id, branch.name])) };
}
function RangeFields({ range, branch = true, single = false }: { range: ReturnType<typeof useRange>; branch?: boolean; single?: boolean }) {
  const branches = useBranches();
  return (
    <>
      {!single && <Field label="From / من"><input type="date" className={inputClass} value={range.from} onChange={event => range.setFrom(event.target.value)} /></Field>}
      <Field label={single ? 'As of / حتى تاريخ' : 'To / إلى'}><input type="date" className={inputClass} value={range.to} onChange={event => range.setTo(event.target.value)} /></Field>
      {branch && (
        <Field label="Branch / الفرع"><select className={inputClass} value={range.branchId} onChange={event => range.setBranchId(event.target.value)}>
          <option value="">Whole shop / كل المحل</option>{branches.list.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
      )}
    </>
  );
}
const rangeText = (range: { from?: string; to: string; branchId?: string }, branchName?: string) => `${range.from ? `${range.from} → ` : ''}${range.to}${branchName ? ` · ${branchName}` : ''}`;

interface JournalLineRow { code: string; nameEn: string; nameAr: string; side: string; amountUsd: string; currency: string; nativeAmount: string; description: string }
interface JournalEntryRow { id: string; number: string; entryDate: string; kind: string; memo: string; sourceType: string; reversalOf: string | null; reversedBy: string | null; createdBy: string | null; debitUsd: string; lines: JournalLineRow[] }
const kindText: Record<string, string> = { AUTO: 'Auto / تلقائي', MANUAL: 'Manual / يدوي', OPENING: 'Opening / افتتاحي', OPENING_CORRECTION: 'Opening correction / تصحيح افتتاحي', REVERSAL: 'Reversal / عكسي' };

export function JournalPanel() {
  const range = useRange(), branches = useBranches();
  const [page, setPage] = useState(1);
  const journal = useAccountingQuery<{ total: number; page: number; pageSize: number; entries: JournalEntryRow[] }>('reports/journal', { from: range.from, to: range.to, branchId: range.branchId || undefined, page, pageSize: 50 });
  const pages = journal.data ? Math.max(1, Math.ceil(journal.data.total / journal.data.pageSize)) : 1;
  return (
    <Section title="Journal / دفتر اليومية" subtitle="Every posted entry in date order. Posted entries never change; corrections appear as reversals. / كل القيود المرحّلة بترتيب التاريخ. لا تتغير القيود المرحّلة؛ التصحيحات تظهر كقيود عكسية." action={<PrintButton />}>
      <PrintHeading title="Journal / دفتر اليومية" range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} /></FilterBar>
      <QueryState query={journal} empty={journal.data?.entries.length === 0}>
        <LedgerTable>
          <thead><tr><th>Entry / القيد</th><th>Account / الحساب</th><th>Description / البيان</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Original / الأصلي</th></tr></thead>
          <tbody>{journal.data?.entries.map(entry => (
            <Fragment key={entry.id}>
              <tr className="bg-slate-50/80 [&>td]:border-t [&>td]:border-slate-200">
                <td colSpan={6}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold tabular-nums text-brand-800">{entry.number}</span>
                    <span className="tabular-nums text-slate-600">{entry.entryDate}</span>
                    <Pill tone={entry.kind === 'REVERSAL' ? 'warn' : entry.kind === 'MANUAL' ? 'open' : 'quiet'}>{kindText[entry.kind] ?? entry.kind}</Pill>
                    <span className="min-w-0 text-slate-800"><bdi dir="auto">{friendlyText(entry.memo)}</bdi></span>
                    {entry.reversalOf && <span className="text-xs text-slate-500">reverses / يعكس {entry.reversalOf}</span>}
                    {entry.reversedBy && <span className="text-xs text-slate-500">reversed by / معكوس بـ {entry.reversedBy}</span>}
                    <span className="ms-auto text-xs text-slate-500">{sourceName(entry.sourceType)} · {entry.createdBy ?? ''}</span>
                  </div>
                  {entry.kind === 'MANUAL' && !entry.reversedBy && <ReverseManualButton entryId={entry.id} number={entry.number} />}
                </td>
              </tr>
              {entry.lines.map((line, index) => (
                <tr key={index}>
                  <td />
                  <td className={line.side === 'CREDIT' ? 'ps-8' : ''}><span className="tabular-nums font-medium">{line.code}</span> <span className="text-slate-600">{line.nameEn}</span></td>
                  <td className="text-slate-600"><bdi dir="auto">{friendlyText(line.description)}</bdi></td>
                  <td className="num">{line.side === 'DEBIT' && <Amount value={line.amountUsd} showZero />}</td>
                  <td className="num">{line.side === 'CREDIT' && <Amount value={line.amountUsd} showZero />}</td>
                  <td className="num text-slate-500">{line.currency !== 'USD' && <Amount value={line.nativeAmount} currency={line.currency} />}</td>
                </tr>
              ))}
            </Fragment>
          ))}</tbody>
        </LedgerTable>
        <Pager page={page} pages={pages} total={journal.data?.total ?? 0} onPage={setPage} />
      </QueryState>
    </Section>
  );
}

function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm print:hidden">
      <span className="text-slate-600">{total} entries / قيد · page {page} of {pages}</span>
      <span className="flex gap-2">
        <button type="button" className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous / السابق</button>
        <button type="button" className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next / التالي</button>
      </span>
    </div>
  );
}

interface LedgerData { account: { code: string; nameEn: string; nameAr: string }; openingUsd: string; openingNative: string | null; currency: string | null; closingUsd: string; total: number; rows: Array<{ entryId: string; number: string; entryDate: string; memo: string; description: string; side: string; amountUsd: string; currency: string; nativeAmount: string; balanceUsd: string; balanceNative: string | null }> }
export function LedgerPanel({ initialAccountId = '' }: { initialAccountId?: string }) {
  const range = useRange(), branches = useBranches();
  const accounts = useAccountingQuery<Account[]>('accounts');
  const [accountId, setAccountId] = useState(initialAccountId);
  const ledger = useAccountingQuery<LedgerData>('reports/ledger', { accountId, from: range.from, to: range.to, branchId: range.branchId || undefined, pageSize: 500 }, Boolean(accountId));
  const postable = (accounts.data ?? []).filter(account => account.isPostable);
  const native = ledger.data?.currency && ledger.data.currency !== 'USD' ? ledger.data.currency : null;
  return (
    <Section title="General ledger / دفتر الأستاذ" subtitle="One account's movements with a running balance. / حركات حساب واحد مع الرصيد الجاري." action={<PrintButton />}>
      <PrintHeading title={`Ledger / الأستاذ — ${ledger.data ? accountLabel(ledger.data.account) : ''}`} range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar>
        <Field label="Account / الحساب" className="!w-96"><select className={inputClass} value={accountId} onChange={event => setAccountId(event.target.value)}>
          <option value="">Choose an account / اختر حسابًا</option>{postable.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}</select></Field>
        <RangeFields range={range} />
      </FilterBar>
      {!accountId ? <Notice tone="info">Choose an account to see its movements. / اختر حسابًا لعرض حركاته.</Notice> : (
        <QueryState query={ledger}>
          {ledger.data && (
            <LedgerTable>
              <thead><tr><th>Date / التاريخ</th><th>Entry / القيد</th><th>Description / البيان</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Balance / الرصيد</th>{native && <th className="num">Balance {native}</th>}</tr></thead>
              <tbody>
                <tr className="bg-slate-50 font-medium"><td colSpan={5}>Opening balance / الرصيد الافتتاحي</td><td className="num"><Amount value={ledger.data.openingUsd} showZero /></td>{native && <td className="num"><Amount value={ledger.data.openingNative} currency={native} showZero /></td>}</tr>
                {ledger.data.rows.map((row, index) => (
                  <tr key={index}>
                    <td className="whitespace-nowrap tabular-nums">{row.entryDate}</td>
                    <td className="tabular-nums text-brand-800">{row.number}</td>
                    <td><bdi dir="auto">{friendlyText(row.description)}</bdi></td>
                    <td className="num">{row.side === 'DEBIT' && <Amount value={row.amountUsd} showZero />}</td>
                    <td className="num">{row.side === 'CREDIT' && <Amount value={row.amountUsd} showZero />}</td>
                    <td className="num font-medium"><Amount value={row.balanceUsd} showZero /></td>
                    {native && <td className="num"><Amount value={row.balanceNative} currency={native} showZero /></td>}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={5}>Closing balance / الرصيد الختامي</td><td className="num"><Amount value={ledger.data.closingUsd} showZero /></td>{native && <td />}</tr></tfoot>
            </LedgerTable>
          )}
        </QueryState>
      )}
    </Section>
  );
}

interface TrialRow { accountId: string; code: string; nameEn: string; nameAr: string; openingDebit: string; openingCredit: string; debit: string; credit: string; closingDebit: string; closingCredit: string }
export function TrialBalancePanel() {
  const range = useRange(), branches = useBranches();
  const tb = useAccountingQuery<{ rows: TrialRow[]; totals: Omit<TrialRow, 'accountId' | 'code' | 'nameEn' | 'nameAr'>; balanced: boolean }>('reports/trial-balance', { from: range.from, to: range.to, branchId: range.branchId || undefined });
  return (
    <Section title="Trial balance / ميزان المراجعة" subtitle="Totals in USD. A single branch can show an imbalance only through transfers between branches. / المجاميع بالدولار. قد يظهر فرع واحد غير متوازن بسبب التحويلات بين الفروع." action={<PrintButton />}>
      <PrintHeading title="Trial balance / ميزان المراجعة" range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} /></FilterBar>
      <QueryState query={tb} empty={tb.data?.rows.length === 0}>
        {tb.data && (
          <div className="space-y-3">
            <Verdict ok={tb.data.balanced} yes="Debits equal credits. / المدين يساوي الدائن." no="Debits and credits differ for this selection. / المدين لا يساوي الدائن لهذا الاختيار." />
            <LedgerTable>
              <thead>
                <tr><th rowSpan={2}>Account / الحساب</th><th colSpan={2} className="!text-center">Opening / افتتاحي</th><th colSpan={2} className="!text-center">Period / الفترة</th><th colSpan={2} className="!text-center">Closing / ختامي</th></tr>
                <tr className="[&>th]:!top-8"><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th></tr>
              </thead>
              <tbody>{tb.data.rows.map(row => (
                <tr key={row.accountId}>
                  <td><span className="tabular-nums font-medium">{row.code}</span> <span className="text-slate-600">{row.nameEn}</span> <span dir="rtl" className="text-xs text-slate-400">{row.nameAr}</span></td>
                  {(['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit'] as const).map(field => <td key={field} className="num"><Amount value={row[field]} /></td>)}
                </tr>
              ))}</tbody>
              <tfoot><tr><td>Total / المجموع</td>{(['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit'] as const).map(field => <td key={field} className="num"><Amount value={tb.data!.totals[field]} showZero /></td>)}</tr></tfoot>
            </LedgerTable>
          </div>
        )}
      </QueryState>
    </Section>
  );
}

interface Line { code: string; nameEn: string; nameAr: string; amountUsd: string }
export function ProfitLossPanel() {
  const range = useRange(), branches = useBranches();
  const pl = useAccountingQuery<{ revenue: Line[]; expenses: Line[]; totalRevenueUsd: string; totalExpensesUsd: string; netProfitUsd: string; managementNote: { en: string; ar: string } }>('reports/profit-and-loss', { from: range.from, to: range.to, branchId: range.branchId || undefined });
  return (
    <Section title="Profit and loss / الأرباح والخسائر" subtitle="Official result from the ledger. / النتيجة الرسمية من الدفاتر." action={<PrintButton />}>
      <PrintHeading title="Profit and loss / الأرباح والخسائر" range={rangeText(range, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} /></FilterBar>
      <QueryState query={pl}>
        {pl.data && (
          <div className="space-y-4">
            <Statement groups={[{ title: 'Revenue / الإيرادات', rows: pl.data.revenue, total: pl.data.totalRevenueUsd }, { title: 'Expenses / المصاريف', rows: pl.data.expenses, total: pl.data.totalExpensesUsd }]}
              result={{ label: Number(pl.data.netProfitUsd) >= 0 ? 'Net profit / صافي الربح' : 'Net loss / صافي الخسارة', value: pl.data.netProfitUsd, good: Number(pl.data.netProfitUsd) >= 0 }} />
            <ManagementNote note={pl.data.managementNote} />
          </div>
        )}
      </QueryState>
    </Section>
  );
}

export function BalanceSheetPanel() {
  const range = useRange(), branches = useBranches();
  const bs = useAccountingQuery<{ assets: Line[]; liabilities: Line[]; equity: Line[]; resultUsd: string; totals: { assetsUsd: string; liabilitiesUsd: string; equityUsd: string }; balanced: boolean }>('reports/balance-sheet', { asOf: range.to, branchId: range.branchId || undefined });
  return (
    <Section title="Balance sheet / الميزانية العمومية" subtitle="The year's result is shown inside equity until it is closed to retained earnings. / تظهر نتيجة السنة ضمن حقوق الملكية حتى تُقفل في الأرباح المحتجزة." action={<PrintButton />}>
      <PrintHeading title="Balance sheet / الميزانية العمومية" range={rangeText({ to: range.to }, branches.name.get(range.branchId))} />
      <FilterBar><RangeFields range={range} single /></FilterBar>
      <QueryState query={bs}>
        {bs.data && (
          <div className="space-y-4">
            <Verdict ok={bs.data.balanced} yes="Assets equal liabilities plus equity. / الأصول تساوي الالتزامات وحقوق الملكية." no="Assets do not equal liabilities plus equity for this selection. / الأصول لا تساوي الالتزامات وحقوق الملكية." />
            <div className="grid gap-4 lg:grid-cols-2">
              <Statement groups={[{ title: 'Assets / الأصول', rows: bs.data.assets, total: bs.data.totals.assetsUsd }]} />
              <Statement groups={[{ title: 'Liabilities / الالتزامات', rows: bs.data.liabilities, total: bs.data.totals.liabilitiesUsd },
                { title: 'Equity / حقوق الملكية', rows: [...bs.data.equity, { code: '—', nameEn: 'Result not yet closed', nameAr: 'نتيجة غير مقفلة', amountUsd: bs.data.resultUsd }], total: bs.data.totals.equityUsd }]} />
            </div>
          </div>
        )}
      </QueryState>
    </Section>
  );
}

function Statement({ groups, result }: { groups: Array<{ title: string; rows: Line[]; total: string }>; result?: { label: string; value: string; good: boolean } }) {
  return (
    <LedgerTable>
      <tbody>
        {groups.map(group => (
          <Fragment key={group.title}>
            <tr><td colSpan={2} className="!border-b-slate-300 !pt-4 text-sm font-semibold text-brand-800">{group.title}</td></tr>
            {group.rows.length === 0 && <tr><td colSpan={2} className="text-slate-400">—</td></tr>}
            {group.rows.map(row => (
              <tr key={`${group.title}-${row.code}-${row.nameEn}`}><td className="ps-6"><span className="tabular-nums text-slate-500">{row.code}</span> {row.nameEn} <span dir="rtl" className="text-xs text-slate-400">{row.nameAr}</span></td><td className="num"><Amount value={row.amountUsd} showZero /></td></tr>
            ))}
            <tr className="font-semibold"><td>Total {group.title}</td><td className="num border-t border-slate-300"><Amount value={group.total} showZero /></td></tr>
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

interface StatementData { name: string; currencies: Array<{ currency: string; opening: string; closing: string; closingUsd: string; rows: Array<{ entryId: string; number: string; entryDate: string; memo: string; account: string; description: string; debit: string | null; credit: string | null; balance: string }> }> }
export function StatementsPanel() {
  const range = useRange();
  const [party, setParty] = useState<'customer' | 'supplier'>('customer');
  const [search, setSearch] = useState(''), [partyId, setPartyId] = useState('');
  const options = useQuery({
    queryKey: ['accounting', 'party-search', party, search],
    queryFn: async () => party === 'customer'
      ? (await customersApi.getCustomers({ search, limit: 20 })).data.map(row => ({ id: row.id, name: row.name }))
      : (await suppliersApi.list({ search, pageSize: 20 })).items.map(row => ({ id: row.id, name: row.name })),
    enabled: search.trim().length >= 2,
  });
  const statement = useAccountingQuery<StatementData>(`reports/statements/${party}/${partyId}`, { from: range.from, to: range.to }, Boolean(partyId));
  return (
    <Section title="Statements / كشوف الحساب" subtitle="Customer and supplier balances as the ledger holds them, per currency. A positive balance is owed to the shop. / أرصدة الزبائن والموردين كما في الدفاتر، لكل عملة. الرصيد الموجب مستحق للمحل." action={<PrintButton />}>
      <PrintHeading title={`Statement / كشف حساب — ${statement.data?.name ?? ''}`} range={rangeText(range)} />
      <FilterBar>
        <Field label="Type / النوع"><select className={inputClass} value={party} onChange={event => { setParty(event.target.value as 'customer' | 'supplier'); setPartyId(''); }}><option value="customer">Customer / زبون</option><option value="supplier">Supplier / مورد</option></select></Field>
        <Field label="Search name or phone / ابحث بالاسم أو الهاتف" className="!w-64"><input className={inputClass} value={search} onChange={event => setSearch(event.target.value)} /></Field>
        <Field label="Choose / اختر" className="!w-64"><select className={inputClass} value={partyId} onChange={event => setPartyId(event.target.value)}>
          <option value="">{search.trim().length < 2 ? 'Type 2+ letters / اكتب حرفين' : 'Choose / اختر'}</option>{(options.data ?? []).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        <RangeFields range={range} branch={false} />
      </FilterBar>
      {!partyId ? <Notice tone="info">Search and choose a customer or supplier. / ابحث واختر زبونًا أو موردًا.</Notice> : (
        <QueryState query={statement} empty={statement.data?.currencies.length === 0}>
          <div className="space-y-6">{statement.data?.currencies.map(bucket => (
            <div key={bucket.currency} className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-800">{statement.data!.name} · {bucket.currency}</h3>
              <LedgerTable>
                <thead><tr><th>Date / التاريخ</th><th>Entry / القيد</th><th>Description / البيان</th><th>Account / الحساب</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th><th className="num">Balance / الرصيد</th></tr></thead>
                <tbody>
                  <tr className="bg-slate-50 font-medium"><td colSpan={6}>Opening balance / الرصيد الافتتاحي</td><td className="num"><Amount value={bucket.opening} currency={bucket.currency} showZero /></td></tr>
                  {bucket.rows.map((row, index) => (
                    <tr key={index}>
                      <td className="whitespace-nowrap tabular-nums">{row.entryDate}</td><td className="tabular-nums text-brand-800">{row.number}</td>
                      <td><bdi dir="auto">{friendlyText(row.memo)}</bdi></td><td className="tabular-nums text-slate-600">{row.account}</td>
                      <td className="num"><Amount value={row.debit} currency={bucket.currency} /></td><td className="num"><Amount value={row.credit} currency={bucket.currency} /></td>
                      <td className="num font-medium"><Amount value={row.balance} currency={bucket.currency} showZero /></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={6}>Closing balance / الرصيد الختامي</td><td className="num"><Amount value={bucket.closing} currency={bucket.currency} showZero /></td></tr></tfoot>
              </LedgerTable>
            </div>
          ))}</div>
        </QueryState>
      )}
    </Section>
  );
}

interface RecRow { key: string; label: Record<string, string | null>; currency: string; operational: string; bridge: string; expected: string; ledger: string; difference: string }
interface Rec { asOf: string; zero: boolean; differenceCount: number; sections: Record<string, RecRow[]>; inventory: { operationalUsd: string; ledgerUsd: string };
  bridges: { r2: Array<{ cashBoxId: string; box: string | null; currency: string | null; walletBalance: string; chequesInClearing: string; count: number; ledgerToCollect: string; ledgerInClearing: string; holds: boolean }>;
    r3: Array<{ supplierId: string; name: string | null; currency: string; issuedNotCleared: string; cheques: string[] }> }; managementNote: { en: string; ar: string } }
const families: Array<[string, string, string]> = [
  ['BOX', 'Cash, bank and cheques / النقد والمصرف والشيكات', 'Treasury box balance / رصيد الصندوق'],
  ['CUSTOMER', 'Customers / الزبائن', 'Customer records / سجلات الزبائن'],
  ['SUPPLIER', 'Suppliers / الموردون', 'Supplier screen / شاشة المورد'],
  ['STAFF', 'Staff / الموظفون', 'Shortages / النواقص'],
  ['INVENTORY', 'Stock (per product) / المخزون (لكل منتج)', 'Saved stock value / قيمة المخزون المحفوظة'],
  ['GRNI', 'Goods received, not billed / بضائع مستلمة غير مفوترة', 'Receipts and bills / الاستلامات والفواتير'],
];

export function ReconciliationPanel() {
  const rec = useAccountingQuery<Rec>('reconciliation');
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const counts = useMemo(() => Object.fromEntries(Object.entries(rec.data?.sections ?? {}).map(([family, rows]) => [family, rows.filter(row => !isZero(row.difference)).length])), [rec.data]);
  return (
    <div className="space-y-6">
      <Section title="Reconciliation / المطابقة" subtitle="Ledger control accounts against the shop's own records. Every difference must be zero; the two approved bridges are shown, not hidden. / حسابات الرقابة في الدفاتر مقابل سجلات المحل. يجب أن يكون كل فرق صفرًا، والجسران المعتمدان ظاهران."
        action={<><label className="inline-flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={onlyDifferences} onChange={event => setOnlyDifferences(event.target.checked)} /> Differences only / الفروق فقط</label><PrintButton /></>}>
        <PrintHeading title="Reconciliation / المطابقة" range={rec.data?.asOf} />
        <QueryState query={rec}>
          {rec.data && (
            <div className="space-y-6">
              <Verdict ok={rec.data.zero} yes="Zero differences. The ledger matches every record. / لا فروق. الدفاتر تطابق كل السجلات." no={`${rec.data.differenceCount} difference(s) to explain. / فروق تحتاج تفسيرًا.`} />
              {families.map(([family, title, source]) => {
                const rows = (rec.data!.sections[family] ?? []).filter(row => !onlyDifferences || !isZero(row.difference));
                if (!rows.length) return null;
                return (
                  <div key={family} className="space-y-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">{title} {counts[family] ? <Pill tone="problem">{counts[family]}</Pill> : <Pill tone="done">0</Pill>}</h3>
                    <LedgerTable>
                      <thead><tr><th>Item / البند</th><th>Account / الحساب</th><th className="num">{source}</th><th className="num">Bridge / الجسر</th><th className="num">Expected / المتوقع</th><th className="num">Ledger / الدفاتر</th><th className="num">Difference / الفرق</th></tr></thead>
                      <tbody>{rows.map(row => (
                        <tr key={row.key}>
                          <td><bdi dir="auto">{row.label.name ?? '—'}</bdi>{row.label.branch && <span className="ms-2 text-xs text-slate-500">{row.label.branch}</span>}</td>
                          <td className="tabular-nums text-slate-600">{row.label.account}</td>
                          <td className="num"><Amount value={row.operational} currency={row.currency} showZero /></td>
                          <td className="num"><Amount value={row.bridge} currency={row.currency} /></td>
                          <td className="num"><Amount value={row.expected} currency={row.currency} showZero /></td>
                          <td className="num"><Amount value={row.ledger} currency={row.currency} showZero /></td>
                          <td className="num">{isZero(row.difference) ? <span className="font-semibold text-emerald-700">0</span> : <Amount value={row.difference} currency={row.currency} tone="problem" />}</td>
                        </tr>
                      ))}</tbody>
                    </LedgerTable>
                  </div>
                );
              })}
              <p className="text-xs text-slate-500">Stock total: records <Amount value={rec.data.inventory.operationalUsd} showZero /> · ledger <Amount value={rec.data.inventory.ledgerUsd} showZero /> USD. Stock reconciles per product; the branch split is attribution only. / المخزون يُطابق لكل منتج؛ توزيع الفروع للإسناد فقط.</p>
            </div>
          )}
        </QueryState>
      </Section>
      {rec.data && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Section title="Cheque wallets (R2) / محافظ الشيكات" subtitle="A wallet's balance = cheques still to collect + deposited cheques waiting to clear. / رصيد المحفظة = شيكات للتحصيل + شيكات مودعة بانتظار الصرف.">
            {rec.data.bridges.r2.length === 0 ? <Notice tone="info">No deposited cheques waiting to clear. / لا شيكات مودعة بانتظار الصرف.</Notice> : (
              <LedgerTable>
                <thead><tr><th>Wallet / المحفظة</th><th className="num">Balance / الرصيد</th><th className="num">To collect / للتحصيل</th><th className="num">In clearing / قيد الصرف</th><th>Holds / يتطابق</th></tr></thead>
                <tbody>{rec.data.bridges.r2.map(row => (
                  <tr key={row.cashBoxId}><td>{row.box} <span className="text-xs text-slate-500">({row.count})</span></td>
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
                  <tr key={`${row.supplierId}-${row.currency}`}><td><bdi dir="auto">{row.name ?? '—'}</bdi></td><td className="num"><Amount value={row.issuedNotCleared} currency={row.currency} showZero /></td><td className="text-xs tabular-nums text-slate-600">{row.cheques.join(', ')}</td></tr>
                ))}</tbody>
              </LedgerTable>
            )}
          </Section>
        </div>
      )}
      {rec.data && <ManagementNote note={rec.data.managementNote} />}
    </div>
  );
}
