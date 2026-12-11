import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { branchesApi } from '../branches/branches';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { accountingErrorText, useAccountingMutation, useAccountingQuery } from './api';
import { accountLabel, Amount, Field, inputClass, LedgerTable, Notice, Pill, QueryState, Section, Verdict, type Account } from './ui';

interface Period { year: number; month: number; from: string; to: string; status: 'OPEN' | 'CLOSED'; closedAt: string | null; closedBy: string | null; history: Array<{ action: string; reason: string | null; by: string | null; at: string }> }
interface Periods { startDate: string; openingPosted: boolean; periods: Period[] }

export function PeriodsPanel() {
  const periods = useAccountingQuery<Periods>('periods');
  const close = useAccountingMutation(), reopen = useAccountingMutation();
  const [reopening, setReopening] = useState<Period>();
  const [reason, setReason] = useState('');
  const [closing, setClosing] = useState<Period>();
  const today = todayAsBusinessDate();
  return (
    <Section title="Months / الأشهر" subtitle="Close a month after it ends and everything in it is posted. Later changes for a closed month post in the next open month. Reopening needs a reason and stays in the history. / أقفل الشهر بعد انتهائه وترحيل كل ما فيه. التغييرات اللاحقة تُرحّل في الشهر المفتوح التالي. إعادة الفتح تحتاج سببًا وتبقى في السجل.">
      <QueryState query={periods} empty={periods.data?.periods.length === 0}>
        {!periods.data?.openingPosted && <div className="mb-3"><Notice>Post the opening entry before closing months. / رحّل القيد الافتتاحي قبل إقفال الأشهر.</Notice></div>}
        {(close.isError || reopen.isError) && <div className="mb-3"><Notice tone="problem">{accountingErrorText(close.error ?? reopen.error)}</Notice></div>}
        <LedgerTable>
          <thead><tr><th>Month / الشهر</th><th>Status / الحالة</th><th>History / السجل</th><th className="print:hidden">Action / إجراء</th></tr></thead>
          <tbody>{periods.data?.periods.map(period => {
            const key = `${period.year}-${String(period.month).padStart(2, '0')}`;
            return (
              <tr key={key}>
                <td className="font-semibold tabular-nums">{key}</td>
                <td>{period.status === 'CLOSED' ? <Pill tone="done">Closed / مقفل</Pill> : <Pill tone="open">Open / مفتوح</Pill>}</td>
                <td className="text-xs leading-5 text-slate-600">
                  {period.history.length === 0 ? '—' : period.history.map((item, index) => (
                    <div key={index}><span className="font-semibold">{item.action === 'CLOSE' ? 'Closed / أُقفل' : 'Reopened / أُعيد فتحه'}</span> · {item.by ?? '—'} · {new Date(item.at).toLocaleString('en-GB')}{item.reason ? ` — ${item.reason}` : ''}</div>
                  ))}
                </td>
                <td className="print:hidden">
                  {period.status === 'OPEN' && period.to < today && periods.data?.openingPosted && (
                    closing === period ? (
                      <span className="flex flex-wrap gap-2">
                        <Button size="sm" isLoading={close.isPending} onClick={() => close.mutate({ path: 'periods/close', body: { year: period.year, month: period.month } }, { onSettled: () => setClosing(undefined) })}>Confirm close / تأكيد الإقفال</Button>
                        <Button size="sm" variant="ghost" onClick={() => setClosing(undefined)}>Cancel / إلغاء</Button>
                      </span>
                    ) : <Button size="sm" variant="secondary" onClick={() => setClosing(period)}>Close month / إقفال الشهر</Button>
                  )}
                  {period.status === 'CLOSED' && (reopening === period ? (
                    <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); reopen.mutate({ path: 'periods/reopen', body: { year: period.year, month: period.month, reason } }, { onSuccess: () => { setReopening(undefined); setReason(''); } }); }}>
                      <Field label="Reason / السبب" className="w-64"><input className={inputClass} value={reason} required maxLength={1000} onChange={event => setReason(event.target.value)} /></Field>
                      <Button size="sm" type="submit" disabled={!reason.trim()} isLoading={reopen.isPending}>Reopen / إعادة فتح</Button>
                      <Button size="sm" variant="ghost" onClick={() => setReopening(undefined)}>Cancel / إلغاء</Button>
                    </form>
                  ) : <Button size="sm" variant="secondary" onClick={() => setReopening(period)}>Reopen… / إعادة فتح…</Button>)}
                </td>
              </tr>
            );
          })}</tbody>
        </LedgerTable>
      </QueryState>
    </Section>
  );
}

interface Line { key: number; accountId: string; side: 'DEBIT' | 'CREDIT'; branchId: string; currency: 'USD' | 'LBP'; nativeAmount: string; amountUsd: string; description: string }
const blank = (key: number, side: 'DEBIT' | 'CREDIT', branchId = ''): Line => ({ key, accountId: '', side, branchId, currency: 'USD', nativeAmount: '', amountUsd: '', description: '' });

export function ManualJournalPanel() {
  const accounts = useAccountingQuery<Account[]>('accounts');
  const branches = useQuery({ queryKey: ['accounting', 'branches'], queryFn: branchesApi.list });
  const usable = useMemo(() => (accounts.data ?? []).filter(account => account.isPostable && account.isActive && !account.isControl), [accounts.data]);
  const [entryDate, setEntryDate] = useState(todayAsBusinessDate());
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<Line[]>([blank(1, 'DEBIT'), blank(2, 'CREDIT')]);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const create = useAccountingMutation<{ number: string }>();
  const usd = (line: Line) => Number(line.currency === 'USD' ? line.nativeAmount : line.amountUsd) || 0;
  const debit = lines.filter(line => line.side === 'DEBIT').reduce((sum, line) => sum + Math.round(usd(line) * 100), 0);
  const credit = lines.filter(line => line.side === 'CREDIT').reduce((sum, line) => sum + Math.round(usd(line) * 100), 0);
  const update = (key: number, patch: Partial<Line>) => setLines(rows => rows.map(row => (row.key === key ? { ...row, ...patch } : row)));
  const balanced = debit === credit && debit > 0;
  const submit = () => create.mutate({ path: 'manual-journals', body: { requestId, entryDate, reason, lines: lines.map(line => ({ accountId: line.accountId, side: line.side, branchId: line.branchId, currency: line.currency,
    nativeAmount: line.nativeAmount, amountUsd: line.currency === 'LBP' ? line.amountUsd : undefined, description: line.description || undefined })) } },
  { onSuccess: () => { setLines([blank(1, 'DEBIT'), blank(2, 'CREDIT')]); setReason(''); setRequestId(crypto.randomUUID()); } });
  return (
    <Section title="Manual journal / قيد يدوي" subtitle="For adjustments no business operation records. It must balance in USD, needs a reason and an open month, and cannot use accounts kept by operations (cash, bank, cheques, customers, suppliers, staff, stock). Fix a posted journal by reversing it. / للتسويات التي لا تسجّلها أي عملية. يجب أن يتوازن بالدولار، ويحتاج سببًا وشهرًا مفتوحًا، ولا يستخدم حسابات تديرها العمليات. صحّح القيد المرحّل بعكسه.">
      <QueryState query={accounts}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Date / التاريخ" className="w-44"><input type="date" className={inputClass} value={entryDate} max={todayAsBusinessDate()} onChange={event => setEntryDate(event.target.value)} /></Field>
            <Field label="Reason / السبب" className="min-w-72 flex-1"><input className={inputClass} value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} placeholder="What and why / ماذا ولماذا" /></Field>
          </div>
          <LedgerTable className="[&_td]:py-1.5">
            <thead><tr><th>Account / الحساب</th><th>Branch / الفرع</th><th>Side / الجهة</th><th>Currency / العملة</th><th className="num">Amount / المبلغ</th><th className="num">USD value / القيمة بالدولار</th><th>Note / ملاحظة</th><th /></tr></thead>
            <tbody>{lines.map(line => (
              <tr key={line.key}>
                <td className="min-w-60"><select aria-label="Account / الحساب" className={inputClass} value={line.accountId} onChange={event => update(line.key, { accountId: event.target.value })}>
                  <option value="">Choose / اختر</option>{usable.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}</select></td>
                <td className="min-w-36"><select aria-label="Branch / الفرع" className={inputClass} value={line.branchId} onChange={event => update(line.key, { branchId: event.target.value })}>
                  <option value="">Choose / اختر</option>{(branches.data ?? []).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></td>
                <td className="min-w-36"><select aria-label="Side / الجهة" className={inputClass} value={line.side} onChange={event => update(line.key, { side: event.target.value as Line['side'] })}><option value="DEBIT">Debit / مدين</option><option value="CREDIT">Credit / دائن</option></select></td>
                <td className="min-w-24"><select aria-label="Currency / العملة" className={inputClass} value={line.currency} onChange={event => update(line.key, { currency: event.target.value as Line['currency'] })}><option>USD</option><option>LBP</option></select></td>
                <td className="w-28 min-w-28"><input aria-label="Amount / المبلغ" dir="ltr" inputMode="decimal" className={`${inputClass} text-end tabular-nums`} value={line.nativeAmount} onChange={event => update(line.key, { nativeAmount: event.target.value.trim() })} /></td>
                <td className="w-28">{line.currency === 'LBP' ? <input aria-label="USD value / القيمة بالدولار" dir="ltr" inputMode="decimal" className={`${inputClass} text-end tabular-nums`} value={line.amountUsd} onChange={event => update(line.key, { amountUsd: event.target.value.trim() })} /> : <span className="block text-end text-slate-500 tabular-nums">{line.nativeAmount || '—'}</span>}</td>
                <td className="min-w-32"><input aria-label="Note / ملاحظة" className={inputClass} value={line.description} maxLength={500} onChange={event => update(line.key, { description: event.target.value })} /></td>
                <td><Button size="sm" variant="ghost" aria-label="Remove line / حذف السطر" disabled={lines.length <= 2} onClick={() => setLines(rows => rows.filter(row => row.key !== line.key))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button></td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td colSpan={4}>Debits / المدين <Amount value={(debit / 100).toFixed(2)} showZero /> · Credits / الدائن <Amount value={(credit / 100).toFixed(2)} showZero /></td>
              <td colSpan={4} className="num">{balanced ? <Pill tone="done">Balanced / متوازن</Pill> : <Pill tone="warn">Difference / الفرق <Amount value={(Math.abs(debit - credit) / 100).toFixed(2)} showZero /></Pill>}</td></tr></tfoot>
          </LedgerTable>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" icon={<Plus />} onClick={() => setLines(rows => [...rows, blank(Math.max(...rows.map(row => row.key)) + 1, 'DEBIT', rows[0]?.branchId)])}>Add line / إضافة سطر</Button>
            <Button disabled={!balanced || !reason.trim() || lines.some(line => !line.accountId || !line.branchId || !line.nativeAmount)} isLoading={create.isPending} onClick={submit}>Post journal / ترحيل القيد</Button>
          </div>
          {create.isError && <Notice tone="problem">{accountingErrorText(create.error)}</Notice>}
          {create.data && <Verdict ok yes={`Posted ${create.data.number}. / تم الترحيل.`} no="" />}
        </div>
      </QueryState>
    </Section>
  );
}

/** Reverse a manual journal from the journal list. */
export function ReverseManualButton({ entryId, number }: { entryId: string; number: string }) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState(''), [date, setDate] = useState(todayAsBusinessDate());
  const reverse = useAccountingMutation<{ number: string }>();
  if (!open) return <Button size="sm" variant="ghost" className="print:hidden" onClick={() => setOpen(true)}>Reverse… / عكس…</Button>;
  return (
    <form className="mt-2 flex flex-wrap items-end gap-2 print:hidden" onSubmit={event => { event.preventDefault(); reverse.mutate({ path: `manual-journals/${entryId}/reverse`, body: { entryDate: date, reason } }); }}>
      <Field label={`Reverse ${number} on / عكس بتاريخ`} className="w-40"><input type="date" className={inputClass} value={date} onChange={event => setDate(event.target.value)} /></Field>
      <Field label="Reason / السبب" className="w-56"><input className={inputClass} value={reason} onChange={event => setReason(event.target.value)} /></Field>
      <Button size="sm" type="submit" disabled={!reason.trim()} isLoading={reverse.isPending}>Reverse / عكس</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel / إلغاء</Button>
      {reverse.isError && <Notice tone="problem">{accountingErrorText(reverse.error)}</Notice>}
      {reverse.data && <Pill tone="done">Reversed by {reverse.data.number}</Pill>}
    </form>
  );
}
