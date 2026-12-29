/** Manual journal, one journal entry, and reversing it: full pages, the result shown beside the form. */
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { Card, DetailHeader } from '../../components/ui';
import { Button, buttonClasses } from '../../components/ui/Button';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { amountError, DateInput, FieldError, FormActions, FormLayout, LeaveAsk, NoteInput, Summary } from '../treasury/extras-page';
import { Field, fieldClass, State } from '../treasury/TreasuryUI';
import { postedEarlier, useAccountingMutation, useAccountingQuery, useDateProblem } from './api';
import {
  AccountName, accountLabel, Amount, friendlyText, KindPill, LedgerTable, Loaded, Notice, Pill, Section, sourceName,
  PartFailed, useBack, useBranchNames, ActionError, type Account, type JournalEntryRow, type JournalLineRow,
} from './ui';

const JOURNAL = '/accounting/journal';
const MONTH_UNKNOWN = 'Could not check whether this month is open; it is checked when you post. / تعذّر التحقق من أن الشهر مفتوح؛ سيُتحقق عند الترحيل.';

interface Draft { key: number; accountId: string; side: 'DEBIT' | 'CREDIT'; branchId: string; currency: 'USD' | 'LBP'; nativeAmount: string; amountUsd: string; description: string }
const blank = (key: number, side: 'DEBIT' | 'CREDIT', branchId = ''): Draft => ({ key, accountId: '', side, branchId, currency: 'USD', nativeAmount: '', amountUsd: '', description: '' });
/** Cents, so that sums are exact. An unfinished amount counts as nothing. */
const cents = (value: string) => (/^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : 0);
/** "05" means 5; the server takes amounts without leading zeros. */
const plain = (value: string) => value.replace(/^0+(?=\d)/, '');
const money = (value: number) => (value / 100).toFixed(2);
const usdOf = (line: Draft) => cents(line.currency === 'USD' ? line.nativeAmount : line.amountUsd);

export function ManualJournalPanel() {
  const navigate = useNavigate();
  const back = useBack(JOURNAL);
  const accounts = useAccountingQuery<Account[]>('accounts');
  const branches = useBranchNames();
  const usable = useMemo(() => (accounts.data ?? []).filter(account => account.isPostable && account.isActive && !account.isControl), [accounts.data]);
  const byId = new Map(usable.map(account => [account.id, account]));
  const today = todayAsBusinessDate();
  const dates = useDateProblem();
  const [entryDate, setEntryDate] = useState(today);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Draft[]>([blank(1, 'DEBIT'), blank(2, 'CREDIT')]);
  // One key for this form, so a retry after a lost answer cannot post it twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const create = useAccountingMutation<{ id: string; number: string }>();
  const once = useSingleSubmit();
  const dirty = Boolean(note || entryDate !== today || lines.length > 2 || lines.some(line => line.accountId || line.branchId || line.nativeAmount || line.amountUsd || line.description));
  const leave = useLeaveWarning(!saved && dirty);

  const debit = lines.filter(line => line.side === 'DEBIT').reduce((sum, line) => sum + usdOf(line), 0);
  const credit = lines.filter(line => line.side === 'CREDIT').reduce((sum, line) => sum + usdOf(line), 0);
  const update = (key: number, patch: Partial<Draft>) => setLines(rows => rows.map(row => (row.key === key ? { ...row, ...patch } : row)));
  const lineErrors = (line: Draft) => ({
    account: line.accountId ? '' : 'Choose an account / اختر حسابًا',
    branch: line.branchId ? '' : 'Choose a branch / اختر فرعًا',
    amount: amountError(line.nativeAmount, line.currency),
    usd: line.currency === 'LBP' ? amountError(line.amountUsd, 'USD') : '',
  });
  const dateError = !entryDate ? 'Choose a date / اختر التاريخ' : entryDate > today ? 'A journal cannot be dated in the future / لا يمكن تأريخ القيد في المستقبل' : dates.problem(entryDate);
  const balanceError = debit === credit && debit > 0 ? '' : 'Debits and credits must be equal and above zero. / يجب أن يتساوى المدين والدائن وأن يكونا أكبر من صفر.';
  const valid = !dateError && !balanceError && lines.every(line => !Object.values(lineErrors(line)).some(Boolean));

  const earlier = postedEarlier(create.error);
  const post = once(async (key: string) => {
    setTried(true);
    if (!valid) return;
    try {
      const entry = await create.mutateAsync({ path: 'manual-journals', body: { requestId: key, entryDate, reason: note, lines: lines.map(line => ({
        accountId: line.accountId, side: line.side, branchId: line.branchId, currency: line.currency, nativeAmount: plain(line.nativeAmount),
        amountUsd: line.currency === 'LBP' ? plain(line.amountUsd) : undefined, description: line.description || undefined })) } });
      setSaved(true);
      // Back to the list it was opened from; otherwise to the journal of that day.
      navigate(back.state.from ? back.to : `${JOURNAL}?from=${entryDate}&to=${entryDate}`, { replace: true, state: { posted: { id: entry.id, number: entry.number } } });
    } catch {
      // Shown beside the form; everything typed stays.
    }
  });
  const submit = (event: FormEvent) => { event.preventDefault(); void post(requestId); };
  /** The earlier try stays posted; what is typed now is its own journal, with its own key. */
  const postAnother = () => { const key = crypto.randomUUID(); setRequestId(key); void post(key); };

  const accountOptions = usable.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>);
  const perAccount = lines.filter(line => byId.has(line.accountId) && usdOf(line) > 0);
  return (
    <Section title="Manual journal / قيد يدوي" subtitle="For adjustments no business operation records. It must balance in USD and sit in an open month, and cannot use accounts kept by operations (cash, bank, cheques, customers, suppliers, staff, stock). Fix a posted journal by reversing it. / للتسويات التي لا تسجّلها أي عملية. يجب أن يتوازن بالدولار وأن يكون في شهر مفتوح، ولا يستخدم حسابات تديرها العمليات. صحّح القيد المرحّل بعكسه.">
      <Loaded query={accounts}>{() => (
        <form onSubmit={submit} noValidate>
          <FormLayout summary={
            <>
              <Summary rows={[
                ['Date / التاريخ', <bdi key="d" dir="ltr">{entryDate || '—'}</bdi>],
                ['Debit / المدين', <Amount key="dr" value={money(debit)} showZero />],
                ['Credit / الدائن', <Amount key="cr" value={money(credit)} showZero />],
                ['Difference / الفرق', <Amount key="x" value={money(Math.abs(debit - credit))} showZero tone={debit === credit ? undefined : 'problem'} />],
              ]} />
              <p>{!balanceError ? <Pill tone="done">Balanced / متوازن</Pill> : <Pill tone="warn">Not balanced yet / غير متوازن بعد</Pill>}</p>
              {perAccount.length > 0 && (
                <ul className="space-y-1 border-t border-slate-200 pt-2 text-sm">
                  {perAccount.map(line => (
                    <li key={line.key}>
                      <AccountName {...byId.get(line.accountId)!} />
                      <span className="flex justify-between gap-2"><span className="text-slate-500">{line.side === 'DEBIT' ? 'Debit / مدين' : 'Credit / دائن'}</span><Amount value={money(usdOf(line))} showZero /></span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          }>
            {branches.failed}
            <Card dense className="space-y-3">
              <div className="max-w-60 space-y-1">
                <DateInput label="Date / التاريخ" value={entryDate} max={today} onChange={setEntryDate} />
                <FieldError message={entryDate || tried ? dateError : ''} />
                {dates.failed && <PartFailed what={MONTH_UNKNOWN} retry={dates.retry} />}
              </div>
              <NoteInput value={note} onChange={setNote} />
            </Card>
            {lines.map((line, index) => {
              const errors = lineErrors(line);
              const shown = (key: keyof typeof errors) => <FieldError message={tried ? errors[key] : ''} />;
              return (
                <Card dense key={line.key} className="space-y-3" data-line={index}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold"><span>Line / السطر</span> <bdi dir="ltr">{index + 1}</bdi></h3>
                    <Button size="sm" variant="ghost" aria-label={`Remove line ${index + 1}`} disabled={lines.length <= 2} onClick={() => setLines(rows => rows.filter(row => row.key !== line.key))}>
                      <Trash2 className="size-4" aria-hidden="true" /> Remove / حذف
                    </Button>
                  </div>
                  <div className="space-y-1">
                    <Field label="Account / الحساب"><select className={fieldClass} value={line.accountId} onChange={event => update(line.key, { accountId: event.target.value })}><option value="">Choose / اختر</option>{accountOptions}</select></Field>
                    {shown('account')}
                  </div>
                  <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))]">
                    <div className="space-y-1">
                      <Field label="Branch / الفرع"><select className={fieldClass} value={line.branchId} onChange={event => update(line.key, { branchId: event.target.value })}>
                        <option value="">Choose / اختر</option>{branches.list.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></Field>
                      {shown('branch')}
                    </div>
                    <Field label="Side / الجهة"><select className={fieldClass} value={line.side} onChange={event => update(line.key, { side: event.target.value as Draft['side'] })}><option value="DEBIT">Debit / مدين</option><option value="CREDIT">Credit / دائن</option></select></Field>
                    <Field label="Currency / العملة"><select className={fieldClass} value={line.currency} onChange={event => update(line.key, { currency: event.target.value as Draft['currency'] })}><option>USD</option><option>LBP</option></select></Field>
                    <div className="space-y-1">
                      <Field label="Amount / المبلغ"><input dir="ltr" inputMode="decimal" className={`${fieldClass} text-end tabular-nums`} value={line.nativeAmount} onChange={event => update(line.key, { nativeAmount: event.target.value.trim() })} /></Field>
                      <FieldError message={tried || line.nativeAmount ? errors.amount : ''} />
                    </div>
                    {line.currency === 'LBP' && (
                      <div className="space-y-1">
                        <Field label="USD value / القيمة بالدولار"><input dir="ltr" inputMode="decimal" className={`${fieldClass} text-end tabular-nums`} value={line.amountUsd} onChange={event => update(line.key, { amountUsd: event.target.value.trim() })} /></Field>
                        {shown('usd')}
                      </div>
                    )}
                  </div>
                  <Field label="Line note (optional) / ملاحظة السطر (اختياري)"><input className={fieldClass} dir="auto" maxLength={500} value={line.description} onChange={event => update(line.key, { description: event.target.value })} /></Field>
                </Card>
              );
            })}
            <Button variant="secondary" size="sm" icon={<Plus />} onClick={() => setLines(rows => [...rows, blank(Math.max(...rows.map(row => row.key)) + 1, 'DEBIT', rows[0]?.branchId)])}>Add line / إضافة سطر</Button>
            {tried && <FieldError message={balanceError} />}
            <ActionError error={create.error} failed="Could not post / تعذّر الترحيل" check={{ to: JOURNAL, label: 'Check the journal / تحقق من اليومية' }} />
            {earlier && (
              <Notice tone="warn">
                <p>Open the earlier journal to check it, or post what is typed now as a second journal. / افتح القيد السابق للتحقق، أو رحّل المكتوب الآن كقيد ثانٍ.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link to={`${JOURNAL}/${earlier.id}`} className={buttonClasses('secondary', 'md')}><span>Open / فتح</span> <bdi dir="ltr">{earlier.number}</bdi></Link>
                  <Button variant="secondary" isLoading={create.isPending} onClick={postAnother}>Post as a second journal / ترحيل كقيد ثانٍ</Button>
                </div>
              </Notice>
            )}
            <FormActions to={back.to} state={back.state} saving={create.isPending} disabled={false} label="Post journal / ترحيل القيد" />
          </FormLayout>
          <LeaveAsk leave={leave} />
        </form>
      )}</Loaded>
    </Section>
  );
}

function EntryLines({ lines, flipped = false }: { lines: JournalLineRow[]; flipped?: boolean }) {
  return (
    <LedgerTable>
      <thead><tr><th>Account / الحساب</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th></tr></thead>
      <tbody>{lines.map((line, index) => {
        const debit = (line.side === 'DEBIT') !== flipped;
        return (
          <tr key={index}>
            <td><AccountName {...line} /><bdi dir="auto" className="user-text block text-xs text-slate-500">{friendlyText(line.description)}</bdi>
              {line.currency !== 'USD' && <span className="block text-xs text-slate-500"><Amount value={line.nativeAmount} currency={line.currency} /></span>}</td>
            <td className="num">{debit && <Amount value={line.amountUsd} showZero />}</td>
            <td className="num">{!debit && <Amount value={line.amountUsd} showZero />}</td>
          </tr>
        );
      })}</tbody>
    </LedgerTable>
  );
}

const canReverse = (entry: JournalEntryRow) => entry.kind === 'MANUAL' && !entry.reversedBy;

export function EntryPage({ entryId }: { entryId: string }) {
  const back = useBack(JOURNAL);
  const entry = useAccountingQuery<JournalEntryRow>(`entries/${entryId}`);
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Back / رجوع" title={<bdi dir="ltr">{entry.data?.number ?? '…'}</bdi>} status={entry.data && <KindPill kind={entry.data.kind} />} print
        actions={entry.data && canReverse(entry.data) ? <Link to={`${JOURNAL}/${entryId}/reverse`} state={back.state} className={buttonClasses('primary', 'md')}>Reverse / عكس</Link> : undefined} />
      <Loaded query={entry} back={{ to: back.to, label: 'Back to the list / العودة للقائمة' }}>{data => (
        <Card dense className="space-y-3">
          <Summary rows={[
            ['Date / التاريخ', <bdi key="d" dir="ltr">{data.entryDate}</bdi>],
            ['Note / البيان', friendlyText(data.memo)],
            ['Source / المصدر', sourceName(data.sourceType)],
            ['Posted by / رحّله', data.createdBy],
            ...(data.reversalOf ? [['Reverses / يعكس', <bdi key="o" dir="ltr">{data.reversalOf}</bdi>] as [string, React.ReactNode]] : []),
            ...(data.reversedBy ? [['Reversed by / معكوس بالقيد', <bdi key="r" dir="ltr">{data.reversedBy}</bdi>] as [string, React.ReactNode]] : []),
          ]} />
          <EntryLines lines={data.lines} />
        </Card>
      )}</Loaded>
    </>
  );
}

export function ReversePage({ entryId }: { entryId: string }) {
  const back = useBack(JOURNAL);
  const entry = useAccountingQuery<JournalEntryRow>(`entries/${entryId}`);
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Back / رجوع" title={<><span>Reverse journal / عكس القيد</span> <bdi dir="ltr">{entry.data?.number ?? ''}</bdi></>} />
      {entry.data === undefined ? <Loaded query={entry} back={{ to: back.to, label: 'Back to the list / العودة للقائمة' }}>{() => <State kind="loading" />}</Loaded> : (
        <>
          {entry.error ? <RefreshFailed onRetry={() => void entry.refetch()} /> : null}
          <ReverseForm entry={entry.data} />
        </>
      )}
    </>
  );
}

function ReverseForm({ entry }: { entry: JournalEntryRow }) {
  const back = useBack(JOURNAL);
  const navigate = useNavigate();
  const today = todayAsBusinessDate();
  const dates = useDateProblem();
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const reverse = useAccountingMutation<{ id: string; number: string }>();
  const once = useSingleSubmit();
  const leave = useLeaveWarning(!saved && canReverse(entry) && Boolean(note || date !== today));
  const dateError = !date ? 'Choose a date / اختر التاريخ'
    : date < entry.entryDate ? 'The reversal cannot be dated before the original. / لا يمكن أن يسبق العكس القيد الأصلي.'
      : date > today ? 'A reversal cannot be dated in the future. / لا يمكن تأريخ العكس في المستقبل.' : dates.problem(date);
  if (!canReverse(entry) && !saved)
    return (
      <Notice tone="info">
        <p>{entry.reversedBy ? <><span>This journal is already reversed by / هذا القيد معكوس بالقيد</span> <bdi dir="ltr">{entry.reversedBy}</bdi></> : 'Only manual journals can be reversed. / يمكن عكس القيود اليدوية فقط.'}</p>
        <Link to={back.to} state={back.state} className="font-semibold underline">Back to the list / العودة للقائمة</Link>
      </Notice>
    );
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    if (dateError) return;
    try {
      const done = await reverse.mutateAsync({ path: `manual-journals/${entry.id}/reverse`, body: { entryDate: date, reason: note } });
      setSaved(true);
      navigate(back.to, { replace: true, state: { ...back.state, posted: { id: done.id, number: done.number } } });
    } catch {
      // Shown beside the form; the entry is read again in case someone else reversed it.
    }
  });
  return (
    <form onSubmit={submit} noValidate>
      <FormLayout summary={
        <Summary rows={[
          ['Original / الأصلي', <bdi key="n" dir="ltr">{entry.number}</bdi>],
          ['Original date / تاريخه', <bdi key="d" dir="ltr">{entry.entryDate}</bdi>],
          ['Reversal date / تاريخ العكس', <bdi key="r" dir="ltr">{date || '—'}</bdi>],
          ['Amount / المبلغ', <Amount key="a" value={entry.debitUsd} showZero />],
        ]} />
      }>
        <Card dense className="space-y-3">
          <div className="max-w-60 space-y-1">
            <DateInput label="Reversal date / تاريخ العكس" value={date} min={entry.entryDate} max={today} onChange={setDate} />
            <FieldError message={dateError} />
            {dates.failed && <PartFailed what={MONTH_UNKNOWN} retry={dates.retry} />}
          </div>
          <NoteInput value={note} onChange={setNote} />
        </Card>
        <Card dense className="space-y-2">
          <h2 className="text-base font-semibold">What the reversal does to each account / أثر العكس على كل حساب</h2>
          <EntryLines lines={entry.lines} flipped />
        </Card>
        <ActionError error={reverse.error} failed="Could not reverse / تعذّر العكس" check={{ to: JOURNAL, label: 'Check the journal / تحقق من اليومية' }} />
        <FormActions to={back.to} state={back.state} saving={reverse.isPending} disabled={false} label="Post reversal / ترحيل القيد العكسي" />
      </FormLayout>
      <LeaveAsk leave={leave} />
    </form>
  );
}
