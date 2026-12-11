import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { branchesApi } from '../branches/branches';
import { accountingErrorText, useAccountingMutation, useAccountingQuery } from './api';
import { Amount, Field, inputClass, LedgerTable, Notice, Pill, PrintButton, PrintHeading, QueryState, Section, sourceName, Verdict } from './ui';

interface Settings { startDate: string; homeBranchId: string | null; openingEntryId: string | null; enabledAt: string | null; captureLiveAt: string }
interface Blocker { code: string; message: string; messageAr: string; count?: number; sample?: string[] }
interface OpeningRow { code: string; nameEn: string; nameAr: string; branchId: string; currency: string; customerId: string | null; supplierId: string | null; staffUserId: string | null; cashBoxId: string | null; productId: string | null; location: string | null; currentNative: string; capturedNative: string; openingNative: string; openingUsd: string }
interface Preview { startDate: string; captureLiveDate: string; lbpRate: string | null; posted: boolean; rows: OpeningRow[]; capital: Array<{ branchId: string; side: string; amountUsd: string }>; totals: { debitUsd: string; creditUsd: string; capitalUsd: string }; blockers: Blocker[]; hash: string; recapturedLate?: LateEvent[] }
interface LateEvent { eventId: string; sourceType: string; sourceId: string; businessDate: string; failureId: string | null; needsReview: boolean }
interface CaptureFailure { id: string; sourceType: string; sourceId: string; changeCount: number; message: string; failedAt: string }
interface Sweep { transactions: number; changes: number; remaining: number; failures: Array<{ transactionId: string; changes: number; message: string }> }
interface Completeness { sweep?: Sweep; captureFailures?: { count: number; rows: CaptureFailure[] }; recapturedLate?: number; complete: boolean; counts: Record<string, number>; uncapturedChanges: Array<{ sourceType: string; count: number }>; total: number; rows: Array<{ eventId: string; sourceType: string; sourceId: string; businessDate: string; status: string; journals: Array<{ number: string }>; positionChanged?: boolean; resolution?: Resolution | null; diagnostics: string[] }> }

interface Resolution { action: string; reason: string | null; newEventId: string | null; userId: string; resolvedAt: string }
const statusText: Record<string, string> = {
  POSTED: 'Posted / مرحّل', OPENING_ABSORBED: 'In opening / ضمن الافتتاحي', NO_MONETARY_EFFECT: 'No money effect / بلا أثر مالي',
  WAITING_FOR_OPENING: 'Waiting for opening / بانتظار الافتتاحي', MISSING: 'Not posted / غير مرحّل', NEEDS_REVIEW: 'Needs review / يحتاج مراجعة',
  RESOLVED: 'Resolved / تمت المعالجة',
};
const statusTone = (status: string) => (status === 'POSTED' ? 'done' : status === 'MISSING' || status === 'NEEDS_REVIEW' ? 'problem' : status === 'WAITING_FOR_OPENING' ? 'warn' : 'quiet') as 'done' | 'problem' | 'warn' | 'quiet';
const dimension = (row: OpeningRow) => row.cashBoxId ? 'Box / صندوق' : row.customerId ? 'Customer / زبون' : row.supplierId ? 'Supplier / مورد' : row.staffUserId ? 'Staff / موظف' : row.location ? `Stock · ${row.location}` : '';

export function OpeningPanel() {
  const settings = useAccountingQuery<Settings>('settings');
  const branches = useQuery({ queryKey: ['accounting', 'branches'], queryFn: branchesApi.list });
  const branchName = useMemo(() => new Map((branches.data ?? []).map(branch => [branch.id, branch.name])), [branches.data]);
  const [startDate, setStartDate] = useState('');
  const [homeBranchId, setHomeBranchId] = useState('');
  useEffect(() => { if (settings.data) { setStartDate(settings.data.startDate.slice(0, 10)); setHomeBranchId(settings.data.homeBranchId ?? ''); } }, [settings.data]);
  const posted = Boolean(settings.data?.openingEntryId);
  const preview = useAccountingQuery<Preview>('opening/preview', { startDate }, Boolean(startDate) && !posted);
  const save = useAccountingMutation(), post = useAccountingMutation<{ number: string; caughtUp: { posted: number } }>(), catchUp = useAccountingMutation<{ examined: number; posted: number }>(), recapture = useAccountingMutation<Sweep>();
  const [confirming, setConfirming] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const completeness = useAccountingQuery<Completeness>('completeness', { status: statusFilter || undefined, pageSize: 200 });

  return (
    <div className="space-y-6">
      <Section title="Books setup / إعداد الدفاتر" subtitle="The books start on the first day of a month, in USD with the original currency kept. These settings lock once the opening entry is posted. / تبدأ الدفاتر في أول يوم من الشهر بالدولار مع الاحتفاظ بالعملة الأصلية، وتُقفل هذه الإعدادات بعد ترحيل القيد الافتتاحي.">
        <QueryState query={settings}>
          <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); save.mutate({ path: 'settings', method: 'patch', body: { startDate, homeBranchId: homeBranchId || undefined } }); }}>
            <Field label="Start date / تاريخ البداية" className="w-44"><input type="date" className={inputClass} value={startDate} disabled={posted} onChange={event => setStartDate(event.target.value)} /></Field>
            <Field label="Home branch for unassigned stock / الفرع الرئيسي للمخزون غير الموزّع" className="w-72">
              <select className={inputClass} value={homeBranchId} disabled={posted} onChange={event => setHomeBranchId(event.target.value)}>
                <option value="">Choose a branch / اختر فرعًا</option>
                {(branches.data ?? []).filter(branch => branch.isActive).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </Field>
            {!posted && <Button type="submit" isLoading={save.isPending}>Save settings / حفظ الإعدادات</Button>}
            {posted && <Pill tone="done">Opening posted / تم ترحيل الافتتاحي</Pill>}
          </form>
          {save.isError && <div className="mt-3"><Notice tone="problem">{accountingErrorText(save.error)}</Notice></div>}
          {settings.data && <p className="mt-3 text-xs text-slate-500">Capture started on / بدأ الالتقاط في {settings.data.captureLiveAt.slice(0, 10)}</p>}
        </QueryState>
      </Section>

      {!posted && (
        <Section title="Opening preview / معاينة القيد الافتتاحي" subtitle="Opening = today's balances minus everything captured on or after the start date. Owner capital balances each branch. / الرصيد الافتتاحي = أرصدة اليوم ناقص كل ما التُقط منذ تاريخ البداية، ورأس مال المالك يوازن كل فرع."
          action={<PrintButton />}>
          <PrintHeading title="Opening preview / معاينة القيد الافتتاحي" range={startDate} />
          <QueryState query={preview}>
            {preview.data && (
              <div className="space-y-4">
                {preview.data.blockers.length > 0 ? (
                  <Notice tone="problem">
                    <p className="font-semibold">Posting is blocked until these are fixed: / الترحيل متوقف حتى معالجة ما يلي:</p>
                    <ul className="mt-1 list-disc ps-5">{preview.data.blockers.map(blocker => (
                      <li key={blocker.code}>{blocker.message} / <span dir="rtl">{blocker.messageAr}</span>{blocker.sample?.length ? ` — ${blocker.sample.slice(0, 5).join(', ')}` : ''}
                        {blocker.code === 'SALES_TAX_PROFILE' && <> <Link to="/settings?section=tax" className="font-semibold text-brand-700 underline print:hidden">Fix in Settings / الإصلاح في الإعدادات</Link></>}</li>
                    ))}</ul>
                  </Notice>
                ) : <Verdict ok yes="Ready to post. Review the balances, then post once. / جاهز للترحيل. راجع الأرصدة ثم رحّل مرة واحدة." no="" />}
                {(preview.data.recapturedLate?.length ?? 0) > 0 && (
                  <Notice tone="info">
                    <p className="font-semibold">Re-captured late (rebuilt after the sale, not at sale time): / أعيد التقاطها لاحقًا (بنيت بعد البيع لا وقت البيع):</p>
                    <ul className="mt-1 list-disc ps-5">{preview.data.recapturedLate!.slice(0, 20).map(item => (
                      <li key={item.eventId}>{item.businessDate} · {sourceName(item.sourceType)}{item.needsReview ? ' — needs review / يحتاج مراجعة' : ''}</li>
                    ))}</ul>
                  </Notice>
                )}
                <div className="grid gap-3 sm:grid-cols-3">
                  <Figure label="Debits / المدين" value={preview.data.totals.debitUsd} />
                  <Figure label="Credits / الدائن" value={preview.data.totals.creditUsd} />
                  <Figure label="Owner capital (balancing) / رأس مال المالك (موازنة)" value={preview.data.totals.capitalUsd} strong />
                </div>
                <p className="text-xs text-slate-500">LBP valued at the official rate on {preview.data.startDate}: / تُقيّم الليرة بالسعر الرسمي: <bdi dir="ltr">{preview.data.lbpRate ?? '—'}</bdi></p>
                <LedgerTable>
                  <thead><tr><th>Account / الحساب</th><th>Branch / الفرع</th><th>Detail / التفصيل</th><th className="num">Today / اليوم</th><th className="num">Captured since start / الملتقط منذ البداية</th><th className="num">Opening / الافتتاحي</th><th className="num">USD</th></tr></thead>
                  <tbody>
                    {preview.data.rows.map((row, index) => (
                      <tr key={index}>
                        <td><span className="font-medium tabular-nums">{row.code}</span> <span className="text-slate-600">{row.nameEn}</span></td>
                        <td>{branchName.get(row.branchId) ?? '—'}</td>
                        <td className="text-slate-600">{dimension(row)}</td>
                        <td className="num"><Amount value={row.currentNative} currency={row.currency} /></td>
                        <td className="num"><Amount value={row.capturedNative} currency={row.currency} /></td>
                        <td className="num font-medium"><Amount value={row.openingNative} currency={row.currency} showZero /></td>
                        <td className="num"><Amount value={row.openingUsd} showZero /></td>
                      </tr>
                    ))}
                    {preview.data.capital.map(row => (
                      <tr key={row.branchId} className="bg-brand-50/50">
                        <td className="font-semibold">101301 Owner capital / رأس مال المالك</td><td>{branchName.get(row.branchId) ?? '—'}</td><td className="text-slate-600">Balancing / موازنة</td>
                        <td /><td /><td className="num font-semibold">{row.side === 'DEBIT' ? '' : '−'}<Amount value={row.amountUsd} showZero /></td><td className="num"><Amount value={row.side === 'DEBIT' ? row.amountUsd : `-${row.amountUsd}`} showZero /></td>
                      </tr>
                    ))}
                  </tbody>
                </LedgerTable>
                <div className="flex flex-wrap items-center gap-3 print:hidden">
                  {!confirming ? (
                    <Button disabled={preview.data.blockers.length > 0} onClick={() => setConfirming(true)}>Post opening entry / ترحيل القيد الافتتاحي</Button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3">
                      <span className="text-sm font-medium text-brand-900">Post once for {preview.data.startDate}? This cannot be undone; later fixes use journals. / الترحيل مرة واحدة ولا يمكن التراجع؛ التصحيحات لاحقًا بقيود.</span>
                      <Button isLoading={post.isPending} onClick={() => post.mutate({ path: 'opening', body: { startDate: preview.data!.startDate, hash: preview.data!.hash } }, { onSettled: () => setConfirming(false) })}>Yes, post / نعم، رحّل</Button>
                      <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel / إلغاء</Button>
                    </div>
                  )}
                </div>
                {post.isError && <Notice tone="problem">{accountingErrorText(post.error)}</Notice>}
              </div>
            )}
          </QueryState>
        </Section>
      )}
      {post.data && <Verdict ok yes={`Opening ${post.data.number} posted; ${post.data.caughtUp.posted} later entries caught up. / تم ترحيل الافتتاحي وتحديث القيود اللاحقة.`} no="" />}

      <Section title="Completeness / الاكتمال" subtitle="Every captured business event is posted, inside the opening, without money effect, or listed here as a problem. / كل حدث ملتقط إمّا مرحّل أو ضمن الافتتاحي أو بلا أثر مالي، أو يظهر هنا كمشكلة."
        action={<><Button variant="secondary" size="sm" isLoading={recapture.isPending} onClick={() => recapture.mutate({ path: 'capture/sweep' })}>Retry capture / إعادة الالتقاط</Button>{posted && <Button variant="secondary" size="sm" isLoading={catchUp.isPending} onClick={() => catchUp.mutate({ path: 'catch-up' })}>Catch up now / تحديث الترحيل</Button>}<PrintButton /></>}>
        <PrintHeading title="Completeness / الاكتمال" />
        {catchUp.data && <div className="mb-3"><Verdict ok yes={`Checked ${catchUp.data.examined}, posted ${catchUp.data.posted}. / تم الفحص والترحيل.`} no="" /></div>}
        {catchUp.isError && <div className="mb-3"><Notice tone="problem">{accountingErrorText(catchUp.error)}</Notice></div>}
        <QueryState query={completeness}>
          {completeness.data && (
            <div className="space-y-4">
              <Verdict ok={completeness.data.complete} yes="Complete: nothing is missing. / مكتمل: لا شيء ناقص." no="Some events are not posted or need review. / بعض الأحداث غير مرحّلة أو تحتاج مراجعة." />
              <div className="flex flex-wrap gap-2 print:hidden">
                {[['', 'All / الكل'], ...Object.keys(statusText).map(key => [key, statusText[key]])].map(([key, label]) => (
                  <button key={key} type="button" onClick={() => setStatusFilter(key)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${statusFilter === key ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-brand-50'}`}>
                    {label}{key && ` · ${completeness.data!.counts[key] ?? 0}`}
                  </button>
                ))}
              </div>
              {recapture.data && <Verdict ok={recapture.data.failures.length === 0} yes={`Re-captured ${recapture.data.changes} change(s). / تمت إعادة الالتقاط.`} no={`${recapture.data.failures.length} group(s) could not be captured. / تعذر التقاط بعض المجموعات.`} />}
              {recapture.isError && <Notice tone="problem">{accountingErrorText(recapture.error)}</Notice>}
              {(completeness.data.captureFailures?.count ?? 0) > 0 && (
                <Notice tone="problem">
                  <p className="font-semibold">{completeness.data.captureFailures!.count} capture(s) failed; the sales and payments were kept. Retry capture before the opening. / فشل التقاط {completeness.data.captureFailures!.count}؛ حُفظت العمليات. أعد الالتقاط قبل الافتتاحي.</p>
                  <ul className="mt-1 list-disc ps-5">{completeness.data.captureFailures!.rows.slice(0, 10).map(item => <li key={item.id}>{new Date(item.failedAt).toLocaleString()} · {item.sourceType} · {item.changeCount} change(s): {item.message}</li>)}</ul>
                </Notice>
              )}
              {(completeness.data.recapturedLate ?? 0) > 0 && <Notice tone="info">{completeness.data.recapturedLate} event(s) were re-captured late from the current rows. / {completeness.data.recapturedLate} حدث أعيد التقاطه لاحقًا.</Notice>}
              {(completeness.data.sweep?.failures.length ?? 0) > 0 && (
                <Notice tone="problem">
                  <p className="font-semibold">Changes saved outside a sale or payment could not be captured. The opening and month close wait for them. / تغييرات محفوظة خارج البيع أو الدفع تعذر التقاطها؛ الافتتاحي والإقفال بانتظارها.</p>
                  <ul className="mt-1 list-disc ps-5">{completeness.data.sweep!.failures.slice(0, 10).map(item => <li key={item.transactionId}>{item.changes} change(s): {item.message}</li>)}</ul>
                </Notice>
              )}
              {completeness.data.uncapturedChanges.length > 0 && <Notice tone="problem">Saved changes with no accounting event: / تغييرات محفوظة بلا حدث محاسبي: {completeness.data.uncapturedChanges.map(row => `${row.sourceType} (${row.count})`).join(', ')}</Notice>}
              <LedgerTable>
                <thead><tr><th>Date / التاريخ</th><th>Source / المصدر</th><th>Status / الحالة</th><th>Journal / القيد</th><th>Notes / ملاحظات</th><th className="print:hidden">Action / إجراء</th></tr></thead>
                <tbody>{completeness.data.rows.map(row => (
                  <tr key={row.eventId}>
                    <td className="whitespace-nowrap tabular-nums">{row.businessDate}</td>
                    <td><span className="font-medium">{sourceName(row.sourceType)}</span> <span className="text-xs text-slate-500">{row.sourceId.slice(0, 8)}</span></td>
                    <td><Pill tone={statusTone(row.status)}>{statusText[row.status] ?? row.status}</Pill></td>
                    <td className="tabular-nums">{row.journals.map(journal => journal.number).join(', ')}</td>
                    <td className="text-xs text-slate-600">{row.diagnostics.join('; ')}{row.resolution && <span className="mt-1 block font-medium text-slate-800">{resolutionText(row.resolution)}</span>}</td>
                    <td className="print:hidden">{row.status === 'NEEDS_REVIEW' && <ReviewActions eventId={row.eventId} positionChanged={Boolean(row.positionChanged)} />}</td>
                  </tr>
                ))}</tbody>
              </LedgerTable>
              {completeness.data.total > completeness.data.rows.length && <p className="text-xs text-slate-500">Showing {completeness.data.rows.length} of {completeness.data.total}. Use the status filter. / يُعرض جزء فقط؛ استخدم فلتر الحالة.</p>}
            </div>
          )}
        </QueryState>
      </Section>
    </div>
  );
}

function resolutionText(resolution: Resolution) {
  const when = resolution.resolvedAt.slice(0, 16).replace('T', ' ');
  return resolution.action === 'REBUILT'
    ? `Rebuilt and posted as a new event, ${when}. / أعيد بناؤه وترحيله كحدث جديد.`
    : `Accepted with no ledger effect, ${when}: ${resolution.reason ?? ''} / قُبل بلا أثر محاسبي.`;
}

/** Admin answers to an event that needs review; neither edits a posted entry. */
export function ReviewActions({ eventId, positionChanged }: { eventId: string; positionChanged: boolean }) {
  const rebuild = useAccountingMutation(), accept = useAccountingMutation();
  const [accepting, setAccepting] = useState(false);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const busy = rebuild.isPending || accept.isPending;
  return (
    <div className="flex min-w-56 flex-col gap-2">
      {!accepting ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} isLoading={rebuild.isPending} onClick={() => rebuild.mutate({ path: `events/${eventId}/rebuild` })}>Rebuild and post / إعادة البناء والترحيل</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAccepting(true)}>Accept as no ledger effect / قبول بلا أثر محاسبي</Button>
        </div>
      ) : (
        <form className="flex flex-col gap-2" onSubmit={event => { event.preventDefault(); accept.mutate({ path: `events/${eventId}/accept`, body: { reason: reason.trim(), ...(positionChanged ? { confirmed } : {}) } }); }}>
          <label className="text-xs font-medium text-slate-700">Reason (required) / السبب (مطلوب)
            <textarea required maxLength={500} rows={2} className={inputClass} value={reason} onChange={event => setReason(event.target.value)} />
          </label>
          {positionChanged && (
            <label className="flex items-start gap-2 text-xs font-medium text-red-800">
              <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-0.5" />
              This event changes the ledger position; nothing will be posted for it. / هذا الحدث يغيّر الرصيد ولن يُرحّل له شيء.
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit" disabled={!reason.trim() || (positionChanged && !confirmed)} isLoading={accept.isPending}>Accept / قبول</Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setAccepting(false)}>Cancel / إلغاء</Button>
          </div>
        </form>
      )}
      {rebuild.isError && <Notice tone="problem">{accountingErrorText(rebuild.error)}</Notice>}
      {accept.isError && <Notice tone="problem">{accountingErrorText(accept.error)}</Notice>}
    </div>
  );
}

function Figure({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${strong ? 'border-brand-200 bg-brand-50' : 'border-slate-200 bg-white'}`}>
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <p className={`mt-1 text-xl ${strong ? 'font-bold text-brand-900' : 'font-semibold text-slate-900'}`}><Amount value={value} showZero /> <span className="text-xs text-slate-500">USD</span></p>
    </div>
  );
}

