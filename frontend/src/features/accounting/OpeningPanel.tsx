/** Books setup, completeness, and posting the opening entry. */
import { Fragment, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Card, DetailHeader, Pagination, Table, TablePanel } from '../../components/ui';
import type { Column } from '../../components/ui';
import { Button, buttonClasses } from '../../components/ui/Button';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { FormLayout, LeaveAsk, Summary, useListAddress } from '../treasury/extras-page';
import { Field, fieldClass } from '../treasury/TreasuryUI';
import { accountingGet, useAccountingMutation, useAccountingQuery } from './api';
import { AccountName, Amount, Empty, LedgerTable, Loaded, Notice, Pill, PrintButton, PrintHeading, Section, sourceName, useBack, useBackHere, useBranchNames, usePrintEvery, Verdict, ActionError } from './ui';

interface Settings { startDate: string; homeBranchId: string | null; openingEntryId: string | null; enabledAt: string | null; captureLiveAt: string }
interface Blocker { code: string; message: string; messageAr: string; count?: number; sample?: string[] }
interface OpeningRow { code: string; nameEn: string; nameAr: string; branchId: string; currency: string; customerId: string | null; supplierId: string | null; staffUserId: string | null; cashBoxId: string | null; productId: string | null; location: string | null; currentNative: string; capturedNative: string; openingNative: string; openingUsd: string }
interface Preview { startDate: string; captureLiveDate: string; lbpRate: string | null; posted: boolean; rows: OpeningRow[]; capital: Array<{ branchId: string; side: string; amountUsd: string }>; totals: { debitUsd: string; creditUsd: string; capitalUsd: string }; blockers: Blocker[]; hash: string; recapturedLate?: LateEvent[] }
interface LateEvent { eventId: string; sourceType: string; sourceId: string; businessDate: string; failureId: string | null; needsReview: boolean }
interface CaptureFailure { id: string; sourceType: string; sourceId: string; changeCount: number; message: string; failedAt: string }
interface Sweep { transactions: number; changes: number; remaining: number; failures: Array<{ transactionId: string; changes: number; message: string }> }
export interface Resolution { action: string; reason: string | null; newEventId: string | null; userId: string; resolvedAt: string }
export interface EventRow { eventId: string; sourceType: string; sourceId: string; businessDate: string; status: string; journals: Array<{ id: string; number: string }>; positionChanged?: boolean; resolution?: Resolution | null; diagnostics: string[] }
interface Completeness { sweep?: Sweep; captureFailures?: { count: number; rows: CaptureFailure[] }; recapturedLate?: number; complete: boolean; counts: Record<string, number>; uncapturedChanges: Array<{ sourceType: string; count: number }>; total: number; rows: EventRow[] }

export const SETUP = '/accounting/setup';
export const statusText: Record<string, string> = {
  POSTED: 'Posted / مرحّل', OPENING_ABSORBED: 'In opening / ضمن الافتتاحي', NO_MONETARY_EFFECT: 'No money effect / بلا أثر مالي',
  WAITING_FOR_OPENING: 'Waiting for opening / بانتظار الافتتاحي', MISSING: 'Not posted / غير مرحّل', NEEDS_REVIEW: 'Needs review / يحتاج مراجعة',
  RESOLVED: 'Resolved / تمت المعالجة',
};
export const statusTone = (status: string) => (status === 'POSTED' ? 'done' : status === 'MISSING' || status === 'NEEDS_REVIEW' ? 'problem' : status === 'WAITING_FOR_OPENING' ? 'warn' : 'quiet') as 'done' | 'problem' | 'warn' | 'quiet';
export function ResolutionText({ resolution }: { resolution: Resolution }) {
  return (
    <span className="block font-medium text-slate-800">
      <span>{resolution.action === 'REBUILT' ? 'Rebuilt and posted as a new event / أعيد بناؤه وترحيله' : 'Accepted with no ledger effect / قُبل بلا أثر محاسبي'}</span>{' '}
      <bdi dir="ltr">{resolution.resolvedAt.slice(0, 16).replace('T', ' ')}</bdi>
      {resolution.reason && <bdi dir="auto" className="user-text block font-normal">{resolution.reason}</bdi>}
    </span>
  );
}
const dimension = (row: OpeningRow) => row.cashBoxId ? 'Box / صندوق' : row.customerId ? 'Customer / زبون' : row.supplierId ? 'Supplier / مورد' : row.staffUserId ? 'Staff / موظف' : row.location ? `Stock · ${row.location}` : '';

export function SetupPanel() {
  const settings = useAccountingQuery<Settings>('settings');
  const state = useLocation().state as { opened?: { number: string; posted: number } } | null;
  return (
    <div className="space-y-4">
      {state?.opened && (
        <Verdict ok><span>Opening entry posted / تم ترحيل القيد الافتتاحي</span><bdi dir="ltr">{state.opened.number}</bdi><span>Later entries caught up / قيود لاحقة رُحّلت</span><bdi dir="ltr">{state.opened.posted}</bdi></Verdict>
      )}
      <Section title="Books setup / إعداد الدفاتر" subtitle="The books start on the first day of a month, in USD with the original currency kept. These settings lock once the opening entry is posted. / تبدأ الدفاتر في أول يوم من الشهر بالدولار مع الاحتفاظ بالعملة الأصلية، وتُقفل هذه الإعدادات بعد ترحيل القيد الافتتاحي.">
        <Loaded query={settings}>{data => <SettingsForm settings={data} />}</Loaded>
      </Section>
      <CompletenessPanel posted={Boolean(settings.data?.openingEntryId)} />
    </div>
  );
}

function SettingsForm({ settings }: { settings: Settings }) {
  const branches = useBranchNames();
  const saved = { startDate: settings.startDate.slice(0, 10), homeBranchId: settings.homeBranchId ?? '' };
  const [draft, setDraft] = useState<{ startDate: string; homeBranchId: string } | null>(null);
  const value = draft ?? saved;
  const dirty = Boolean(draft && (draft.startDate !== saved.startDate || draft.homeBranchId !== saved.homeBranchId));
  const posted = Boolean(settings.openingEntryId);
  const save = useAccountingMutation();
  const once = useSingleSubmit();
  const leave = useLeaveWarning(!posted && dirty);
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    if (!value.startDate) return;
    try {
      await save.mutateAsync({ path: 'settings', method: 'patch', body: { startDate: value.startDate, homeBranchId: value.homeBranchId || undefined } });
      setDraft(null);
    } catch {
      // Shown below; what was chosen stays.
    }
  });
  return (
    <>
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit} noValidate>
        <div className="w-48"><Field label="Start date / تاريخ البداية"><input type="date" className={fieldClass} value={value.startDate} disabled={posted} onChange={event => setDraft({ ...value, startDate: event.target.value })} /></Field></div>
        <div className="w-80">
          <Field label="Home branch for unassigned stock / الفرع الرئيسي للمخزون غير الموزّع">
            <select className={fieldClass} value={value.homeBranchId} disabled={posted} onChange={event => setDraft({ ...value, homeBranchId: event.target.value })}>
              <option value="">Choose a branch / اختر فرعًا</option>
              {branches.list.filter(branch => branch.isActive).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </Field>
        </div>
        {!posted && <Button type="submit" isLoading={save.isPending}>Save settings / حفظ الإعدادات</Button>}
        {posted && <Pill tone="done">Opening posted / تم ترحيل الافتتاحي</Pill>}
      </form>
      {!value.startDate && <p role="alert" className="text-sm font-semibold text-red-700">Choose a start date. / اختر تاريخ البداية.</p>}
      {branches.failed}
      {save.isSuccess && !dirty && <Verdict ok>Settings saved. / حُفظت الإعدادات.</Verdict>}
      <ActionError error={save.error} failed="Could not save / تعذّر الحفظ" />
      <p className="text-xs text-slate-500"><span>Capture started on / بدأ الالتقاط في</span> <bdi dir="ltr">{settings.captureLiveAt.slice(0, 10)}</bdi></p>
      {!posted && (dirty
        ? <p className="text-sm text-amber-800">Save the settings before reviewing the opening entry. / احفظ الإعدادات قبل مراجعة القيد الافتتاحي.</p>
        : <Link to={`${SETUP}/opening`} className={buttonClasses('primary', 'md')}>Review the opening entry / مراجعة القيد الافتتاحي</Link>)}
      <LeaveAsk leave={leave} />
    </>
  );
}

function CompletenessPanel({ posted }: { posted: boolean }) {
  const list = useListAddress();
  const status = list.params.get('status') ?? '';
  const here = useBackHere();
  const params = { status: status || undefined };
  const completeness = useAccountingQuery<Completeness>('completeness', { ...params, page: list.page, pageSize: list.pageSize });
  const catchUp = useAccountingMutation<{ examined: number; posted: number }>(), recapture = useAccountingMutation<Sweep>();
  const once = useSingleSubmit();
  const run = once(async (mutation: typeof catchUp | typeof recapture, path: string) => {
    catchUp.reset(); recapture.reset();
    try { await mutation.mutateAsync({ path }); } catch { /* shown below */ }
  });
  const all = usePrintEvery(async () => {
    const rows: EventRow[] = [];
    for (let page = 1, total = 1; rows.length < total; page += 1) {
      const next = await accountingGet<Completeness>('completeness', { ...params, page, pageSize: 500 });
      rows.push(...next.rows); total = next.total;
      if (!next.rows.length) break;
    }
    return rows;
  });
  const columns: Column<EventRow>[] = [
    { header: 'Date / التاريخ', accessor: row => <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{row.businessDate}</bdi> },
    { header: 'Source / المصدر', accessor: row => <span className="block"><span className="font-medium">{sourceName(row.sourceType)}</span><bdi dir="ltr" className="block text-xs text-slate-500">{row.sourceId.slice(0, 8)}</bdi></span> },
    { header: 'Status / الحالة', accessor: row => <Pill tone={statusTone(row.status)}>{statusText[row.status] ?? row.status}</Pill> },
    { header: 'Journal / القيد', accessor: row => row.journals.map(journal => <Link key={journal.id} to={`/accounting/journal/${journal.id}`} state={here} className="block whitespace-nowrap font-semibold text-brand-700 hover:underline"><bdi dir="ltr">{journal.number}</bdi></Link>) },
  ];
  return (
    <Section title="Completeness / الاكتمال" subtitle="Every captured business event is posted, inside the opening, without money effect, or listed here as a problem. / كل حدث ملتقط إمّا مرحّل أو ضمن الافتتاحي أو بلا أثر مالي، أو يظهر هنا كمشكلة."
      action={<><Button variant="secondary" size="sm" isLoading={recapture.isPending} onClick={() => void run(recapture, 'capture/sweep')}>Retry capture / إعادة الالتقاط</Button>{posted && <Button variant="secondary" size="sm" isLoading={catchUp.isPending} onClick={() => void run(catchUp, 'catch-up')}>Catch up now / تحديث الترحيل</Button>}<PrintButton onClick={all.print} failed={all.failed} /></>}>
      <PrintHeading title="Completeness / الاكتمال" />
      {catchUp.data && <Verdict ok><span>Events checked / أحداث فُحصت</span><bdi dir="ltr">{catchUp.data.examined}</bdi><span>Posted / رُحّلت</span><bdi dir="ltr">{catchUp.data.posted}</bdi></Verdict>}
      <ActionError error={catchUp.error} failed="Could not catch up / تعذّر تحديث الترحيل" />
      {recapture.data && (
        <Verdict ok={recapture.data.failures.length === 0}>
          {recapture.data.failures.length === 0
            ? <><span>Changes captured / تغييرات التُقطت</span><bdi dir="ltr">{recapture.data.changes}</bdi></>
            : <><span>Groups that could not be captured / مجموعات تعذر التقاطها</span><bdi dir="ltr">{recapture.data.failures.length}</bdi></>}
        </Verdict>
      )}
      <ActionError error={recapture.error} failed="Could not capture / تعذّر الالتقاط" />
      <Loaded query={completeness}>{data => (
        <>
          <Verdict ok={data.complete}>{data.complete ? 'Complete: nothing is missing. / مكتمل: لا شيء ناقص.' : 'Some events are not posted or need review. / بعض الأحداث غير مرحّلة أو تحتاج مراجعة.'}</Verdict>
          <div className="flex flex-wrap gap-2 print:hidden" role="group" aria-label="Status / الحالة">
            {['', ...Object.keys(statusText)].map(key => (
              <button key={key} type="button" aria-pressed={status === key} onClick={() => list.set({ status: key })}
                className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${status === key ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-brand-50'}`}>
                <span>{key ? statusText[key] : 'All / الكل'}</span>{key && <bdi dir="ltr" className="ms-2 tabular-nums">{data.counts[key] ?? 0}</bdi>}
              </button>
            ))}
          </div>
          {(data.captureFailures?.count ?? 0) > 0 && (
            <Notice tone="problem">
              <p className="font-semibold"><span>Captures that failed; the sales and payments were kept. Retry capture before the opening. / التقاطات فشلت؛ حُفظت العمليات. أعد الالتقاط قبل الافتتاحي.</span> <bdi dir="ltr">{data.captureFailures!.count}</bdi></p>
              <ul className="list-disc ps-5">{data.captureFailures!.rows.slice(0, 10).map(item => <li key={item.id} className="user-text"><bdi dir="ltr">{new Date(item.failedAt).toLocaleString('en-GB')}</bdi> <span>{sourceName(item.sourceType)}</span> <bdi dir="auto">{item.message}</bdi></li>)}</ul>
            </Notice>
          )}
          {(data.recapturedLate ?? 0) > 0 && <Notice tone="info"><span>Events re-captured late from the current rows / أحداث أعيد التقاطها لاحقًا</span> <bdi dir="ltr">{data.recapturedLate}</bdi></Notice>}
          {(data.sweep?.failures.length ?? 0) > 0 && (
            <Notice tone="problem">
              <p className="font-semibold">Changes saved outside a sale or payment could not be captured. The opening and month close wait for them. / تغييرات محفوظة خارج البيع أو الدفع تعذر التقاطها؛ الافتتاحي والإقفال بانتظارها.</p>
              <ul className="list-disc ps-5">{data.sweep!.failures.slice(0, 10).map(item => <li key={item.transactionId} className="user-text"><bdi dir="auto">{item.message}</bdi></li>)}</ul>
            </Notice>
          )}
          {data.uncapturedChanges.length > 0 && <Notice tone="problem"><span>Saved changes with no accounting event / تغييرات محفوظة بلا حدث محاسبي:</span> {data.uncapturedChanges.map(row => <span key={row.sourceType} className="me-3"><span>{sourceName(row.sourceType)}</span> <bdi dir="ltr">{row.count}</bdi></span>)}</Notice>}
          <TablePanel footer={<Pagination currentPage={list.page} totalPages={Math.max(1, Math.ceil(data.total / list.pageSize))} onPageChange={page => list.set({ page: String(page) })}
            pageSize={list.pageSize} onPageSizeChange={size => list.set({ pageSize: String(size) })} />}>
            <Table framed={false} data={all.rows ?? data.rows} columns={columns} keyExtractor={row => row.eventId}
              detail={row => (row.diagnostics.length || row.resolution || row.status === 'NEEDS_REVIEW') ? (
                // Its own line under the row, so long notes never push a column off the screen.
                <span className="user-text block pb-2 text-xs text-slate-600">
                  <bdi dir="auto">{row.diagnostics.join('; ')}</bdi>{row.resolution && <ResolutionText resolution={row.resolution} />}
                  {row.status === 'NEEDS_REVIEW' && <Link to={`${SETUP}/review/${row.eventId}`} state={here} className="block text-sm font-semibold text-brand-700 underline print:hidden">Review / مراجعة</Link>}
                </span>
              ) : null}
              emptyState={<Empty>{status ? 'No events with this status. Choose “All”. / لا أحداث بهذه الحالة.' : 'No events yet. They appear as sales and payments are saved. / لا أحداث بعد.'}</Empty>} />
          </TablePanel>
        </>
      )}</Loaded>
    </Section>
  );
}

export function OpeningPage() {
  const back = useBack(SETUP);
  const settings = useAccountingQuery<Settings>('settings');
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Setup / الإعداد" title="Opening entry / القيد الافتتاحي" />
      <Loaded query={settings} back={{ to: back.to, label: 'Setup / الإعداد' }}>{data => data.openingEntryId
        ? <Notice tone="info">The opening entry is already posted. / تم ترحيل القيد الافتتاحي.</Notice>
        : <OpeningPreview startDate={data.startDate.slice(0, 10)} />}</Loaded>
    </>
  );
}

function OpeningPreview({ startDate }: { startDate: string }) {
  const navigate = useNavigate();
  const branches = useBranchNames();
  const preview = useAccountingQuery<Preview>('opening/preview', { startDate });
  const post = useAccountingMutation<{ number: string; caughtUp: { posted: number } }>();
  const once = useSingleSubmit();
  const [confirming, setConfirming] = useState(false);
  const send = once(async (data: Preview) => {
    setConfirming(false);
    try {
      const done = await post.mutateAsync({ path: 'opening', body: { startDate: data.startDate, hash: data.hash } });
      navigate(SETUP, { replace: true, state: { opened: { number: done.number, posted: done.caughtUp.posted } } });
    } catch {
      // Shown beside the preview.
    }
  });
  return (
    <Loaded query={preview}>{data => (
      <FormLayout summary={
        <>
          <Summary rows={[
            ['Start date / تاريخ البداية', <bdi key="s" dir="ltr">{data.startDate}</bdi>],
            ['Debits / المدين', <Amount key="d" value={data.totals.debitUsd} showZero />],
            ['Credits / الدائن', <Amount key="c" value={data.totals.creditUsd} showZero />],
            ['Owner capital (balancing) / رأس مال المالك (موازنة)', <Amount key="o" value={data.totals.capitalUsd} showZero />],
            ['LBP rate / سعر الليرة', <bdi key="r" dir="ltr">{data.lbpRate ?? '—'}</bdi>],
          ]} />
          <p className="text-xs leading-5 text-slate-600">Posted once; it cannot be undone. Later fixes use manual journals. / يُرحّل مرة واحدة ولا يمكن التراجع؛ التصحيحات لاحقًا بقيود.</p>
          <Button className="w-full print:hidden" disabled={data.blockers.length > 0} isLoading={post.isPending} onClick={() => setConfirming(true)}>Post opening entry / ترحيل القيد الافتتاحي</Button>
          <PrintButton />
        </>
      }>
        <PrintHeading title="Opening preview / معاينة القيد الافتتاحي" range={data.startDate} />
        {data.blockers.length > 0 ? (
          <Notice tone="problem">
            <p className="font-semibold">Posting is blocked until these are fixed: / الترحيل متوقف حتى معالجة ما يلي:</p>
            <ul className="list-disc ps-5">{data.blockers.map(blocker => (
              <li key={blocker.code} className="user-text"><span>{blocker.message}</span> <span dir="rtl" className="block">{blocker.messageAr}</span>
                {blocker.sample?.length ? <bdi dir="ltr" className="block text-xs">{blocker.sample.slice(0, 5).join(', ')}</bdi> : null}
                {blocker.code === 'SALES_TAX_PROFILE' && <Link to="/settings?section=tax" className="font-semibold text-brand-700 underline print:hidden">Fix in Settings / الإصلاح في الإعدادات</Link>}
                {blocker.code === 'EVENTS_NEED_REVIEW' && <Link to={`${SETUP}?status=NEEDS_REVIEW`} className="font-semibold text-brand-700 underline print:hidden">Review the events / مراجعة الأحداث</Link>}
              </li>
            ))}</ul>
          </Notice>
        ) : <Verdict ok>Ready to post. Review the balances, then post once. / جاهز للترحيل. راجع الأرصدة ثم رحّل مرة واحدة.</Verdict>}
        {(data.recapturedLate?.length ?? 0) > 0 && (
          <Notice tone="info">
            <p className="font-semibold">Re-captured late (rebuilt after the sale, not at sale time): / أعيد التقاطها لاحقًا (بنيت بعد البيع لا وقت البيع):</p>
            <ul className="list-disc ps-5">{data.recapturedLate!.slice(0, 20).map(item => (
              <li key={item.eventId}><bdi dir="ltr">{item.businessDate}</bdi> <span>{sourceName(item.sourceType)}</span>{item.needsReview && <Pill tone="problem">Needs review / يحتاج مراجعة</Pill>}</li>
            ))}</ul>
          </Notice>
        )}
        {branches.failed}
        <ActionError error={post.error} failed="Could not post the opening / تعذّر ترحيل الافتتاحي" check={{ to: SETUP, label: 'Check setup / تحقق من الإعداد' }} />
        <Card dense>
          <LedgerTable>
            {/* Each account has its own line, so the figures never squeeze the name or leave the screen. */}
            <thead><tr><th className="num">Today / اليوم</th><th className="num">Since start / منذ البداية</th><th className="num">Opening / الافتتاحي</th><th className="num">USD</th></tr></thead>
            <tbody>
              {data.rows.map((row, index) => (
                <Fragment key={index}>
                  <tr><td colSpan={4} className="!border-b-0 !pb-0"><AccountName {...row} /> <span className="text-xs text-slate-500"><bdi>{branches.name.get(row.branchId) ?? '—'}</bdi> <span>{dimension(row)}</span></span></td></tr>
                  <tr>
                    <td className="num"><Amount value={row.currentNative} currency={row.currency} /></td>
                    <td className="num"><Amount value={row.capturedNative} currency={row.currency} /></td>
                    <td className="num font-medium"><Amount value={row.openingNative} currency={row.currency} showZero /></td>
                    <td className="num"><Amount value={row.openingUsd} showZero /></td>
                  </tr>
                </Fragment>
              ))}
              {data.capital.map(row => (
                <Fragment key={row.branchId}>
                  <tr className="bg-brand-50/50"><td colSpan={4} className="!border-b-0 !pb-0"><AccountName code="101301" nameEn="Owner capital (balancing)" nameAr="رأس مال المالك (موازنة)" /> <bdi className="text-xs text-slate-500">{branches.name.get(row.branchId) ?? '—'}</bdi></td></tr>
                  <tr className="bg-brand-50/50">
                    <td /><td />
                    <td className="num font-semibold"><Amount value={row.side === 'DEBIT' ? row.amountUsd : `-${row.amountUsd}`} showZero /></td>
                    <td className="num"><Amount value={row.side === 'DEBIT' ? row.amountUsd : `-${row.amountUsd}`} showZero /></td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </LedgerTable>
          {data.rows.length === 0 && <Empty>There are no balances to open yet. / لا أرصدة لفتحها بعد.</Empty>}
        </Card>
        {confirming && (
          <ConfirmPopup title="Post the opening entry? / ترحيل القيد الافتتاحي؟" message="It is posted once and cannot be undone. Later fixes use journals. / يُرحّل مرة واحدة ولا يمكن التراجع عنه."
            onCancel={() => setConfirming(false)} onConfirm={() => void send(data)} />
        )}
      </FormLayout>
    )}</Loaded>
  );
}
