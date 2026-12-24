import { normalizeFinancialError } from '../customer-financial/utils/financial-form-errors';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../hooks/useAuth';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { formatBusinessDate, formatMoney } from '../customer-financial/utils/financial-format';
import { collectionFilters, collectionsApi, outcomes, type CollectionFilter, type CollectionMetadata, type FollowUpPayload, type Outcome } from './collections.api';
import { useWhatsAppMessage } from '../customer-communication/hooks/useWhatsAppMessage';
import { WhatsAppMessageComposer } from '../customer-communication/components/WhatsAppMessageComposer';

export const businessToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const cents = (amount: string) => { const [whole, fraction = ''] = amount.split('.'); return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0')); };
const shiftDate = (date: string, days: number) => { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); };
/** Matches the backend's LATE_LOGGING_DAYS: a forgotten call can be logged up to 60 days late. */
const LATE_LOGGING_DAYS = 60;
const primaryButton = 'min-h-11 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50';
const futureDate = () => { const date = new Date(`${businessToday()}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + 7); return date.toISOString().slice(0, 10); };
const CHANNEL_LABEL: Record<string, string> = { CALL: 'Call', WHATSAPP: 'WhatsApp', IN_PERSON: 'In person', OTHER: 'Other' };
const PROMISE_STATUS: Record<string, string> = { OPEN: 'Open', KEPT: 'Kept', PARTLY_KEPT: 'Partly kept', BROKEN: 'Broken', REPLACED: 'Replaced' };
const button = 'min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50';
const FILTER_AR: Record<CollectionFilter, string> = {
  contactToday: 'للمتابعة اليوم', dueSoon: 'يستحق قريبًا', promised: 'وعد بالدفع', brokePromise: 'لم يفِ بالوعد',
  noAnswer: 'لا رد', unreachable: 'تعذّر الوصول', disputed: 'معترض', reliable: 'ملتزم بالدفع',
};
const OUTCOME_AR: Record<Outcome, string> = {
  REMINDED: 'تم التذكير', PROMISED: 'وعد بالدفع', NO_ANSWER: 'لا رد',
  CALL_BACK: 'معاودة الاتصال', DISPUTED: 'معترض', REFUSED: 'رفض الدفع',
};
/** English first; the Arabic sits under it, smaller and gray. */
function Bi({ en, ar }: { en: string; ar: string }) {
  return <><span className="block">{en}</span><span lang="ar" dir="rtl" className="block text-xs font-normal text-slate-500">{ar}</span></>;
}
export const scoreLabel = (score: CollectionMetadata['promiseScore']) => score ? `${score.kept}/${score.total} kept` : 'No promises yet';
export function FollowUpChip({ label = 'Not contacted' }: { label?: string }) {
  const tone = /Broke promise|Unreachable/.test(label) ? 'bg-red-50 text-red-800' : /No answer|Call back|Disputed/.test(label) ? 'bg-amber-50 text-amber-800' : /Promised|Promise kept/.test(label) ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700';
  return <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{label}</span>;
}
export function FollowUpFilters({ counts, selected, onChange }: { counts?: Partial<Record<CollectionFilter, number>>; selected?: CollectionFilter; onChange: (value?: CollectionFilter) => void }) {
  return <nav aria-label="Follow-up filters" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>button]:shrink-0">
    <button className={`${button} ${!selected ? 'border-brand-600 bg-brand-50 text-brand-800' : ''}`} type="button" aria-pressed={!selected} onClick={() => onChange(undefined)}><Bi en="All customers" ar="كل الزبائن" /></button>
    {collectionFilters.map(([key, label]) => <button key={key} type="button" aria-pressed={selected === key} onClick={() => onChange(key)} className={`${button} ${selected === key ? 'border-brand-600 bg-brand-50 text-brand-800' : ''}`}><span className="block">{label} <span className="tabular-nums">{counts?.[key] ?? 0}</span></span><span lang="ar" dir="rtl" className="block text-xs font-normal text-slate-500">{FILTER_AR[key]}</span></button>)}
  </nav>;
}
export interface FollowUpCustomer { id: string; name: string; phone: string; branchId?: string }
export function LogResultDialog({ customer, overdueAmount, nextDueAmount, outstanding, onClose, onSaved }: {
  customer: FollowUpCustomer; overdueAmount: string; nextDueAmount?: string; outstanding: string; onClose: () => void; onSaved: () => void;
}) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [amount, setAmount] = useState(overdueAmount !== '0.00' ? overdueAmount : nextDueAmount ?? '0.00');
  const [date, setDate] = useState(futureDate);
  const today = businessToday();
  const [contactedOn, setContactedOn] = useState(today);
  const earliestCall = shiftDate(today, -LATE_LOGGING_DAYS);
  const [note, setNote] = useState('');
  const [channel, setChannel] = useState<FollowUpPayload['channel']>('CALL');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [composer, setComposer] = useState(false);
  const [openedWhatsApp, setOpenedWhatsApp] = useState(false);
  const [confirmSent, setConfirmSent] = useState(false);
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const once = useSingleSubmit();
  // The latest saved result, so Not contacted can take it back.
  const history = useQuery({ queryKey: ['collections', customer.id, customer.branchId], queryFn: () => collectionsApi.customer(customer.id, customer.branchId) });
  const lastResult = history.data?.followUps.find(contact => !contact.voidedAt);
  const lastLabel = lastResult ? outcomes.find(([value]) => value === lastResult.outcome)?.[1] ?? lastResult.outcome : '';
  const notContacted = async () => {
    // An unsaved pick is just cleared; nothing is sent.
    if (outcome !== null || !lastResult || !isAdmin) { setOutcome(null); return; }
    setError(''); setBusy(true);
    try { await collectionsApi.void(lastResult.id, customer.branchId); onSaved(); onClose(); }
    catch (failure) { setError(normalizeFinancialError(failure).message); }
    finally { setBusy(false); }
  };
  const save = async (value: Outcome, selectedChannel = channel) => {
    setError('');
    if (value === 'PROMISED' && (!/^\d+(\.\d{1,2})?$/.test(amount) || cents(amount) <= 0n || cents(amount) > cents(outstanding))) { setError('Enter a Promise to Pay amount greater than zero and no more than outstanding.'); return; }
    if (!contactedOn || contactedOn > today || contactedOn < earliestCall) { setError(`Choose a call date from the last ${LATE_LOGGING_DAYS} days.`); return; }
    if (['PROMISED', 'CALL_BACK'].includes(value) && (!date || date < contactedOn)) { setError('The date cannot be before the call date.'); return; }
    setBusy(true);
    try {
      await collectionsApi.log({ customerId: customer.id, outcome: value, channel: selectedChannel, note: note || undefined,
        ...(contactedOn !== today ? { contactedOn } : {}),
        ...(value === 'PROMISED' ? { promise: { amount, date } } : {}), ...(value === 'CALL_BACK' ? { callBackOn: date } : {}) }, customer.branchId);
      onSaved(); onClose();
    } catch (failure) { setError(normalizeFinancialError(failure).message); }
    finally { setBusy(false); }
  };
  const closeComposer = () => { setComposer(false); if (openedWhatsApp) setConfirmSent(true); };
  return <>
    <GuardedModal isOpen={!composer} keepsDraft={composer} busy={busy} onClose={onClose} title={`Log result · ${customer.name}`} size="md" description="Choose the customer's answer. No answer and Reminded save immediately.">
      {confirmSent ? <div className="space-y-3"><p><Bi en="Did you send it?" ar="هل أرسلت الرسالة؟" /></p><button type="button" className={button} disabled={busy} onClick={() => void once(save)('REMINDED', 'WHATSAPP')}><Bi en="Yes" ar="نعم" /></button> <button type="button" className={button} onClick={() => setConfirmSent(false)}><Bi en="No" ar="لا" /></button></div> : <>
      <label className="mb-3 flex flex-wrap items-center gap-2 text-sm text-slate-700"><span><Bi en="Call date" ar="تاريخ الاتصال" /></span>
        <input className="rounded-lg border border-slate-300 p-2" type="date" min={earliestCall} max={today} value={contactedOn} onChange={event => setContactedOn(event.target.value)} />
        {contactedOn !== today && <span className="text-xs text-amber-800">Logging a past call · <span lang="ar" dir="rtl">تسجيل اتصال سابق</span></span>}
      </label>
      <div className="grid grid-cols-2 gap-2">{outcomes.map(([value, label]) => <button key={value} type="button" className={`${button} min-h-14 ${value === outcome ? 'border-brand-600 bg-brand-50' : ''}`} disabled={busy} aria-pressed={outcome === value} data-choice={value === 'NO_ANSWER' || value === 'REMINDED' ? undefined : true} onClick={() => {
        if (value === 'NO_ANSWER' || value === 'REMINDED') void once(save)(value);
        else { setOutcome(value); if (value === 'CALL_BACK') setDate(today); }
      }}><Bi en={label} ar={OUTCOME_AR[value]} /></button>)}
        {/* Clears an unsaved pick; with nothing picked, an admin's click undoes the last saved result. */}
        <button type="button" className={`${button} col-span-2 ${outcome === null && !lastResult ? 'border-slate-400 bg-slate-100' : ''}`} disabled={busy || (outcome === null && (!lastResult || !isAdmin))} aria-pressed={outcome === null && !lastResult} data-reset-choice={note || contactedOn !== today || channel !== 'CALL' ? undefined : true} onClick={() => void once(notContacted)()}><Bi en="Not contacted" ar="لم يتم التواصل" />
          {outcome === null && lastResult && <span className="mt-1 block text-xs font-normal text-slate-500">{isAdmin ? `Undo ${lastLabel} · ${formatBusinessDate(lastResult.businessDate.slice(0, 10))}` : `Last: ${lastLabel} · only an admin can undo`}</span>}
        </button>
      </div>
      {outcome && <form className="mt-4 space-y-3" onSubmit={event => { event.preventDefault(); void once(save)(outcome); }}>
        {outcome === 'PROMISED' && <label className="block text-sm"><Bi en="Promise to Pay (USD)" ar="مبلغ الوعد (دولار)" /><input autoFocus className="mt-1 block w-full rounded-lg border p-2" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} required /></label>}
        {['PROMISED', 'CALL_BACK'].includes(outcome) && <label className="block text-sm">{outcome === 'PROMISED' ? <Bi en="Promised date" ar="تاريخ الوعد" /> : <Bi en="Call back on" ar="موعد معاودة الاتصال" />}<input className="mt-1 block w-full rounded-lg border p-2" type="date" min={earliestCall} value={date} onChange={event => {
          const value = event.target.value;
          setDate(value);
          // A date before the call means the call itself was earlier (logged late).
          if (value && value < contactedOn && value >= earliestCall) setContactedOn(value);
        }} required /></label>}
        <button className={primaryButton} type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save follow-up'}</button>
      </form>}
      <details className="mt-4 text-sm"><summary className="cursor-pointer">Note and channel (optional) <span lang="ar" dir="rtl" className="text-xs text-slate-500">· ملاحظة ووسيلة التواصل (اختياري)</span></summary><label className="mt-2 block"><Bi en="Note" ar="ملاحظة" /><textarea className="mt-1 block w-full rounded-lg border p-2" maxLength={4000} value={note} onChange={event => setNote(event.target.value)} /></label><label className="mt-2 block"><Bi en="Channel" ar="وسيلة التواصل" /><select className="ml-2 rounded-lg border p-2" value={channel} onChange={event => setChannel(event.target.value as FollowUpPayload['channel'])}><option value="CALL">Call · اتصال</option><option value="WHATSAPP">WhatsApp · واتساب</option><option value="IN_PERSON">In person · حضوريًا</option><option value="OTHER">Other · أخرى</option></select></label></details>
      <button className="mt-4 text-sm font-semibold text-brand-700 underline" type="button" onClick={() => setComposer(true)}>Send WhatsApp reminder <span lang="ar" dir="rtl" className="font-normal text-slate-500 no-underline">· إرسال تذكير عبر واتساب</span></button>
      </>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </GuardedModal>
    {composer && <ReminderComposer customer={customer} onOpened={() => setOpenedWhatsApp(true)} onClose={closeComposer} />}
  </>;
}
function ReminderComposer({ customer, onOpened, onClose }: { customer: FollowUpCustomer; onOpened: () => void; onClose: () => void }) {
  const { state, actions } = useWhatsAppMessage({ customer, presetType: 'DEBT_REMINDER', onWhatsAppOpened: onOpened });
  return <GuardedModal isOpen onClose={onClose} title="Send WhatsApp reminder" size="xl"><WhatsAppMessageComposer state={state} actions={actions} /></GuardedModal>;
}
const compactButton = 'inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600';
export function FollowUpButton({ customer, overdueAmount = '0.00', nextDueAmount, outstanding = '0.00', compact = false }: { customer: FollowUpCustomer; overdueAmount?: string; nextDueAmount?: string; outstanding?: string; compact?: boolean }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const refresh = () => { for (const key of ['collections', 'receivables', 'dashboard', 'report-rows']) void queryClient.invalidateQueries({ queryKey: [key] }); };
  if (!['ADMIN', 'ACCOUNTANT'].includes(user?.role ?? '')) return null;
  return <><button className={compact ? compactButton : button} type="button" onClick={() => setOpen(true)} aria-label={`Log result for ${customer.name}`}>Log result</button>{open && <LogResultDialog customer={customer} overdueAmount={overdueAmount} nextDueAmount={nextDueAmount} outstanding={outstanding} onClose={() => setOpen(false)} onSaved={refresh} />}</>;
}
export function FollowUpSection({ customer, limit = 10 }: { customer: FollowUpCustomer; limit?: number }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const once = useSingleSubmit();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['collections', customer.id, customer.branchId], queryFn: () => collectionsApi.customer(customer.id, customer.branchId) });
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4" aria-label={`Follow-up for ${customer.name}`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">Follow-up</h2>{data && <FollowUpButton customer={customer} overdueAmount={data.overdueAmount} nextDueAmount={data.nextDueAmount} outstanding={data.outstanding} />}</div>
    {isLoading && <p role="status">Loading follow-up…</p>}{isError && <button type="button" className={button} onClick={() => void refetch()}>Retry follow-up history</button>}
    {data && <><div className="flex flex-wrap gap-3 text-sm"><FollowUpChip label={data.followUpLabel} /><span>{scoreLabel(data.promiseScore)}</span></div>
      <ol className="divide-y divide-slate-100">{data.followUps.slice(0, limit).map(contact => <li key={contact.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{formatBusinessDate(contact.businessDate.slice(0, 10))} · {outcomes.find(([value]) => value === contact.outcome)?.[1]} · {CHANNEL_LABEL[contact.channel] ?? contact.channel}{contact.voidedAt ? ' · Voided' : ''}{contact.note ? ` · ${contact.note}` : ''}</span>{user?.role === 'ADMIN' && !contact.voidedAt && <button type="button" className="text-red-700 underline" onClick={once(async () => { try { await collectionsApi.void(contact.id, customer.branchId); await queryClient.invalidateQueries({ queryKey: ['collections'] }); await queryClient.invalidateQueries({ queryKey: ['receivables'] }); } catch { setError('Could not void follow-up. Try again.'); } })}>Void</button>}</li>)}</ol>
      {!data.followUps.length && <p className="text-sm text-slate-500">No follow-ups yet.</p>}
      <h3 className="text-sm font-semibold">Promises to Pay</h3><ul className="space-y-2 text-sm">{data.promises.map(promise => { const voided = data.followUps.some(contact => contact.id === promise.followUpId && contact.voidedAt); return <li key={promise.id} className={voided ? 'text-slate-400' : undefined}>{formatMoney(promise.promisedAmount)} · {formatBusinessDate(promise.promisedDate.slice(0, 10))} · {voided ? 'Voided' : PROMISE_STATUS[promise.status] ?? promise.status} · {formatMoney(promise.paidTowardAmount)} paid</li>; })}</ul>
    </>}{error && <p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
