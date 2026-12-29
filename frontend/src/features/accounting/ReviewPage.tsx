/** Answering one event that needs review, on its own page. */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, DetailHeader } from '../../components/ui';
import { Button } from '../../components/ui/Button';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { FieldError, FormLayout, LeaveAsk, NoteInput, Summary } from '../treasury/extras-page';
import { useAccountingMutation, useAccountingQuery } from './api';
import { ResolutionText, SETUP, statusText, statusTone, type EventRow } from './OpeningPanel';
import { AccountName, Amount, LedgerTable, Loaded, Notice, Pill, sourceName, useBack, ActionError } from './ui';

interface Moved { code: string; nameEn: string; nameAr: string; side: string; amountUsd: string }
interface Detail extends EventRow { effect: Moved[] }
type Rebuilt = { possible: false; message: string } | { possible: true; status: string; entryDate: string | null; effect: Moved[]; hash: string };

function Effect({ lines }: { lines: Moved[] }) {
  if (lines.length === 0) return <p className="text-sm text-slate-600">It changes no ledger amount. / لا يغيّر أي مبلغ في الدفاتر.</p>;
  return (
    <LedgerTable>
      <thead><tr><th>Account / الحساب</th><th className="num">Debit / مدين</th><th className="num">Credit / دائن</th></tr></thead>
      <tbody>{lines.map(line => (
        <tr key={line.code}><td><AccountName {...line} /></td><td className="num">{line.side === 'DEBIT' && <Amount value={line.amountUsd} showZero />}</td><td className="num">{line.side === 'CREDIT' && <Amount value={line.amountUsd} showZero />}</td></tr>
      ))}</tbody>
    </LedgerTable>
  );
}

export function ReviewPage({ eventId }: { eventId: string }) {
  const back = useBack(SETUP);
  const event = useAccountingQuery<Detail>(`events/${eventId}`);
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Setup / الإعداد" title="Review an event / مراجعة حدث" status={event.data && <Pill tone={statusTone(event.data.status)}>{statusText[event.data.status] ?? event.data.status}</Pill>} />
      <Loaded query={event} back={{ to: back.to, label: 'Setup / الإعداد' }}>{data => <ReviewForm event={data} />}</Loaded>
    </>
  );
}

function ReviewForm({ event }: { event: Detail }) {
  const back = useBack(SETUP);
  const navigate = useNavigate();
  const rebuild = useAccountingMutation(), accept = useAccountingMutation();
  const once = useSingleSubmit();
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const leave = useLeaveWarning(!saved && Boolean(note || confirmed));
  const open = event.status === 'NEEDS_REVIEW';
  const result = useAccountingQuery<Rebuilt>(`events/${event.eventId}/rebuild`, undefined, open);
  const ready = result.data?.possible ? result.data : null;
  const busy = rebuild.isPending || accept.isPending;
  const finish = (reviewed: 'REBUILT' | 'ACCEPTED') => { setSaved(true); navigate(back.to, { replace: true, state: { ...back.state, reviewed } }); };
  const doRebuild = once(async () => {
    if (!ready) return;
    accept.reset();
    try { await rebuild.mutateAsync({ path: `events/${event.eventId}/rebuild`, body: { expected: ready.hash } }); finish('REBUILT'); } catch { /* shown below */ }
  });
  const doAccept = once(async (submit: FormEvent) => {
    submit.preventDefault();
    setTried(true);
    if (event.positionChanged && !confirmed) return;
    rebuild.reset();
    try {
      await accept.mutateAsync({ path: `events/${event.eventId}/accept`, body: { reason: note, ...(event.positionChanged ? { confirmed } : {}) } });
      finish('ACCEPTED');
    } catch { /* shown below; the event is read again */ }
  });
  return (
    <form onSubmit={doAccept} noValidate>
      <FormLayout summary={
        <>
          <Summary rows={[
            ['Source / المصدر', sourceName(event.sourceType)],
            ['Reference / المرجع', <bdi key="r" dir="ltr">{event.sourceId.slice(0, 8)}</bdi>],
            ['Date / التاريخ', <bdi key="d" dir="ltr">{event.businessDate}</bdi>],
          ]} />
          <p className="text-xs leading-5 text-slate-600">Neither answer edits a posted entry. Rebuild posts it from the record as it is now; accepting posts nothing. / لا يعدّل أي خيار قيدًا مرحّلًا. إعادة البناء ترحّله من السجل الحالي؛ والقبول لا يرحّل شيئًا.</p>
        </>
      }>
        <Card dense className="space-y-2">
          <h2 className="text-base font-semibold">Why it needs review / سبب المراجعة</h2>
          <p className="user-text text-sm" dir="auto">{event.diagnostics.join('; ') || '—'}</p>
          {event.resolution && <ResolutionText resolution={event.resolution} />}
        </Card>
        <Card dense className="space-y-2">
          <h2 className="text-base font-semibold">What the saved event would move / ما يحرّكه الحدث المحفوظ</h2>
          <Effect lines={event.effect} />
        </Card>
        {!open ? <Notice tone="info">This event no longer needs an answer. / هذا الحدث لم يعد يحتاج إلى إجابة.</Notice> : (
          <>
            <Card dense className="space-y-2">
              <h2 className="text-base font-semibold">Rebuild and post / إعادة البناء والترحيل</h2>
              <p className="text-sm text-slate-600">Recommended when the record is right now. / الأفضل عندما يكون السجل صحيحًا الآن.</p>
              <h3 className="text-sm font-semibold">What rebuilding posts now / ما ترحّله إعادة البناء الآن</h3>
              <Loaded query={result}>{data => !data.possible
                ? <Notice tone="warn"><p className="font-semibold">It cannot be rebuilt now: / لا يمكن إعادة بنائه الآن:</p><p dir="auto">{data.message}</p></Notice>
                : (
                  <>
                    <p className="text-sm text-slate-600">{data.entryDate ? <><span>Dated / بتاريخ</span> <bdi dir="ltr">{data.entryDate}</bdi></>
                      : data.status === 'OFF' ? 'Nothing is posted until the opening entry is. / لا يُرحّل شيء قبل القيد الافتتاحي.' : null}</p>
                    <Effect lines={data.effect} />
                  </>
                )}</Loaded>
              <Button disabled={busy || !ready || result.isFetching} isLoading={rebuild.isPending} onClick={() => void doRebuild()}>Rebuild and post / إعادة البناء والترحيل</Button>
              <ActionError error={rebuild.error} failed="Could not rebuild / تعذّرت إعادة البناء" />
            </Card>
            <Card dense className="space-y-3">
              <h2 className="text-base font-semibold">Accept as no ledger effect / قبول بلا أثر محاسبي</h2>
              {event.positionChanged && (
                <>
                  <label className="flex items-start gap-2 text-sm font-medium text-red-800">
                    <input type="checkbox" className="mt-1 size-4" checked={confirmed} onChange={change => setConfirmed(change.target.checked)} />
                    <span>This event changes the ledger position; nothing will be posted for it. / هذا الحدث يغيّر الرصيد ولن يُرحّل له شيء.</span>
                  </label>
                  <FieldError message={tried && !confirmed ? 'Tick the box above to accept it. / ضع علامة في المربع للقبول.' : ''} />
                </>
              )}
              <NoteInput value={note} onChange={setNote} />
              <Button type="submit" variant="secondary" disabled={busy} isLoading={accept.isPending}>Accept / قبول</Button>
              <ActionError error={accept.error} failed="Could not accept / تعذّر القبول" />
            </Card>
          </>
        )}
      </FormLayout>
      <LeaveAsk leave={leave} />
    </form>
  );
}
