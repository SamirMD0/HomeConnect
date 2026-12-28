import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Card, DetailHeader, Table, TablePanel } from '../../components/ui';
import type { Column } from '../../components/ui';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { FormActions, FormLayout, LeaveAsk, NoteInput, Summary } from '../treasury/extras-page';
import { useAccountingMutation, useAccountingQuery } from './api';
import { Amount, Empty, Loaded, Notice, Pill, Section, useBack, useBackHere, Verdict, ActionError } from './ui';

interface History { action: string; reason: string | null; by: string | null; at: string }
interface Period { year: number; month: number; from: string; to: string; status: 'OPEN' | 'CLOSED'; closedAt: string | null; closedBy: string | null; history: History[] }
interface Periods { startDate: string; openingPosted: boolean; periods: Period[] }
interface Detail extends Period { openingPosted: boolean; ended: boolean; entries: number; debitUsd: string; creditUsd: string; missing: number; needsReview: number; uncovered: number }

const MONTHS = '/accounting/months';
const keyOf = (period: Period) => `${period.year}-${String(period.month).padStart(2, '0')}`;
const StatusPill = ({ status }: { status: Period['status'] }) =>
  status === 'CLOSED' ? <Pill tone="done">Closed / مقفل</Pill> : <Pill tone="open">Open / مفتوح</Pill>;

function HistoryList({ history }: { history: History[] }) {
  if (!history.length) return <span className="text-slate-400">—</span>;
  return (
    <ul className="space-y-1 text-xs leading-5 text-slate-600">
      {history.map((item, index) => (
        <li key={index} className="flex flex-wrap gap-x-2">
          <span className="font-semibold">{item.action === 'CLOSE' ? 'Closed / أُقفل' : 'Reopened / أُعيد فتحه'}</span>
          <bdi className="user-text">{item.by ?? '—'}</bdi>
          <bdi dir="ltr">{new Date(item.at).toLocaleString('en-GB')}</bdi>
          {item.reason && <bdi dir="auto" className="user-text w-full">{item.reason}</bdi>}
        </li>
      ))}
    </ul>
  );
}

export function PeriodsPanel() {
  const periods = useAccountingQuery<Periods>('periods');
  const here = useBackHere();
  const done = (useLocation().state as { done?: { month: string; action: string } } | null)?.done;
  const columns: Column<Period>[] = [
    { header: 'Month / الشهر', accessor: period => <Link to={`${MONTHS}/${keyOf(period)}/${period.status === 'OPEN' ? 'close' : 'reopen'}`} state={here} className="font-semibold tabular-nums text-brand-700 hover:underline"><bdi dir="ltr">{keyOf(period)}</bdi></Link> },
    { header: 'Status / الحالة', accessor: period => <StatusPill status={period.status} /> },
    { header: 'History / السجل', accessor: period => <HistoryList history={period.history} /> },
  ];
  return (
    <Section title="Months / الأشهر" subtitle="Close a month after it ends and everything in it is posted. Later changes for a closed month post in the next open month. A closed month can be reopened, and both stay in the history. / أقفل الشهر بعد انتهائه وترحيل كل ما فيه. التغييرات اللاحقة تُرحّل في الشهر المفتوح التالي. يمكن إعادة فتح الشهر ويبقى ذلك في السجل.">
      {done && <Verdict ok><span>{done.action === 'close' ? 'Month closed / أُقفل الشهر' : 'Month reopened / أُعيد فتح الشهر'}</span><bdi dir="ltr">{done.month}</bdi></Verdict>}
      <Loaded query={periods}>{data => (
        <>
          {!data.openingPosted && <Notice>Post the opening entry before closing months. / رحّل القيد الافتتاحي قبل إقفال الأشهر.</Notice>}
          <TablePanel>
            <Table framed={false} data={data.periods} columns={columns} keyExtractor={keyOf}
              rowActions={period => period.status === 'CLOSED'
                ? [{ label: 'Reopen / إعادة فتح', to: `${MONTHS}/${keyOf(period)}/reopen`, state: here }]
                : [{ label: 'Close month / إقفال الشهر', to: `${MONTHS}/${keyOf(period)}/close`, state: here }]}
              emptyState={<Empty>No months yet. The books start on the date chosen in Setup. / لا أشهر بعد.</Empty>} />
          </TablePanel>
        </>
      )}</Loaded>
    </Section>
  );
}

export function MonthActionPage({ month, action }: { month: string; action: 'close' | 'reopen' }) {
  const back = useBack(MONTHS);
  const [year, number] = month.split('-').map(Number);
  const valid = /^\d{4}-\d{2}$/.test(month) && number >= 1 && number <= 12;
  const detail = useAccountingQuery<Detail>(`periods/${year}/${number}`, undefined, valid);
  const title = action === 'close' ? 'Close month / إقفال الشهر' : 'Reopen month / إعادة فتح الشهر';
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Months / الأشهر" title={<><span>{title}</span> <bdi dir="ltr">{month}</bdi></>} status={detail.data && <StatusPill status={detail.data.status} />} />
      {!valid ? <Notice tone="problem">This is not a month. / هذا ليس شهرًا.</Notice> : (
        <Loaded query={detail} back={{ to: back.to, label: 'Months / الأشهر' }}>{data => <MonthForm detail={data} month={month} action={action} />}</Loaded>
      )}
    </>
  );
}

/** Why the server would refuse to close this month, in the same order it checks. */
function blockers(detail: Detail) {
  const list: Array<{ text: string; count?: number; to?: string }> = [];
  if (!detail.openingPosted) list.push({ text: 'The opening entry is not posted yet. / لم يُرحّل القيد الافتتاحي بعد.', to: '/accounting/setup' });
  if (!detail.ended) list.push({ text: 'The month has not ended yet. / لم ينتهِ الشهر بعد.' });
  if (detail.uncovered) list.push({ text: 'Saved changes wait to be captured. Use Retry capture. / تغييرات بانتظار الالتقاط.', count: detail.uncovered, to: '/accounting/setup' });
  if (detail.missing) list.push({ text: 'Events are not posted. Use Catch up. / أحداث غير مرحّلة.', count: detail.missing, to: '/accounting/setup?status=MISSING' });
  if (detail.needsReview) list.push({ text: 'Events need review. / أحداث تحتاج مراجعة.', count: detail.needsReview, to: '/accounting/setup?status=NEEDS_REVIEW' });
  return list;
}

function MonthForm({ detail, month, action }: { detail: Detail; month: string; action: 'close' | 'reopen' }) {
  const back = useBack(MONTHS);
  const navigate = useNavigate();
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const run = useAccountingMutation();
  const once = useSingleSubmit();
  const leave = useLeaveWarning(!saved && Boolean(note));
  const applies = action === 'close' ? detail.status === 'OPEN' : detail.status === 'CLOSED';
  const blocked = action === 'close' ? blockers(detail) : [];
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    try {
      await run.mutateAsync({ path: `periods/${action}`, body: { year: detail.year, month: detail.month, ...(action === 'reopen' ? { reason: note } : {}) } });
      setSaved(true);
      navigate(back.to, { replace: true, state: { ...back.state, done: { month, action } } });
    } catch {
      // Shown beside the form; the month is read again.
    }
  });
  const summary = (
    <Summary rows={[
      ['From / من', <bdi key="f" dir="ltr">{detail.from}</bdi>],
      ['To / إلى', <bdi key="t" dir="ltr">{detail.to}</bdi>],
      [action === 'close' ? 'Entries that will be locked / قيود ستُقفل' : 'Entries in the month / قيود الشهر', <bdi key="e" dir="ltr">{detail.entries}</bdi>],
      ['Debit / المدين', <Amount key="dr" value={detail.debitUsd} showZero />],
      ['Credit / الدائن', <Amount key="cr" value={detail.creditUsd} showZero />],
    ]} />
  );
  return (
    <form onSubmit={submit} noValidate>
      <FormLayout summary={summary}>
        {!applies && !saved ? (
          <Notice tone="info">{detail.status === 'CLOSED' ? 'This month is already closed. / هذا الشهر مقفل.' : 'This month is already open. / هذا الشهر مفتوح.'}</Notice>
        ) : (
          <Card dense className="space-y-3">
            <p className="text-sm leading-6 text-slate-700">
              {action === 'close'
                ? 'After closing, nothing new is posted into this month: later changes for it post in the next open month, and manual journals cannot be dated in it. Entries already posted do not change. / بعد الإقفال لا يُرحّل شيء جديد في هذا الشهر: التغييرات اللاحقة تُرحّل في الشهر المفتوح التالي، ولا يمكن تأريخ قيد يدوي فيه. القيود المرحّلة لا تتغير.'
                : 'After reopening, changes and manual journals dated in this month can post into it again. / بعد إعادة الفتح يمكن ترحيل التغييرات والقيود اليدوية في هذا الشهر مجددًا.'}
            </p>
            {blocked.length > 0 && (
              <Notice tone="warn">
                <p className="font-semibold">This month cannot be closed yet: / لا يمكن إقفال الشهر بعد:</p>
                <ul className="list-disc ps-5">{blocked.map(item => (
                  <li key={item.text}>{item.to ? <Link to={item.to} className="underline">{item.text}</Link> : item.text} {item.count ? <bdi dir="ltr" className="font-semibold">{item.count}</bdi> : null}</li>
                ))}</ul>
              </Notice>
            )}
            {action === 'reopen' && <NoteInput value={note} onChange={setNote} />}
          </Card>
        )}
        <Card dense><h2 className="mb-2 text-sm font-semibold">History / السجل</h2><HistoryList history={detail.history} /></Card>
        <ActionError error={run.error} failed={action === 'close' ? 'Could not close the month / تعذّر إقفال الشهر' : 'Could not reopen the month / تعذّر فتح الشهر'}
          check={{ to: MONTHS, label: 'Check the months / تحقق من الأشهر' }} />
        {applies && <FormActions to={back.to} state={back.state} saving={run.isPending} disabled={blocked.length > 0} label={action === 'close' ? 'Close month / إقفال الشهر' : 'Reopen month / إعادة فتح الشهر'} />}
      </FormLayout>
      <LeaveAsk leave={leave} />
    </form>
  );
}
