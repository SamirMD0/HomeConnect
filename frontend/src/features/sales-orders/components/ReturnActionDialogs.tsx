import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Button, FormField, Input, Textarea } from '../../../components/ui';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { RecordBranchLine, useRecordBranch } from '../../branches/scope/branch-ui';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { salesReturnsApi } from '../api/sales-orders.api';
import type { Currency, SalesReturnRequest } from '../types/sales-orders.types';
import { DestinationField } from '../../treasury/DestinationField';
import { CHECK_RETURNS, saveError } from '../utils/sales-errors';

/**
 * Sends the dialog's writes under the record's branch, so they work from "All
 * branches" too. Draws again once that is in place: the cash box list reads it.
 */
function useDialogBranch(branchId: string | undefined) {
  useRecordBranch(branchId);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => { redraw(); }, [branchId]);
}

/** Runs a returns action once, refreshes every figure it may have changed, and reports the result. */
function useReturnAction(action: () => Promise<unknown>, done: string, onClose: () => void) {
  const client = useQueryClient();
  const once = useSingleSubmit();
  const [failure, setFailure] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: action,
    onSuccess: () => client.invalidateQueries(),
    // It may have gone through: show what the server has now.
    onError: () => { void client.invalidateQueries(); },
  });
  const run = () => once(async () => {
    setFailure(null);
    try {
      await mutation.mutateAsync();
    } catch (error) {
      setFailure(saveError(error, CHECK_RETURNS, 'The action failed / تعذر تنفيذ الإجراء'));
      return;
    }
    toast.success(done);
    onClose();
  })();
  return { run, busy: mutation.isPending, failure };
}

/** The frame of a returns action: whose record it is, the fields, what went wrong, the buttons. */
function ActionModal({ title, branchId, record, action, confirm, onClose, children }: {
  title: string; branchId?: string; record: ReactNode; action: ReturnType<typeof useReturnAction>;
  confirm: { label: string; danger?: boolean; blocked?: boolean }; onClose: () => void; children: ReactNode;
}) {
  return <GuardedModal isOpen onClose={onClose} busy={action.busy} title={title}>
    <div className="space-y-4">
      <RecordBranchLine branchId={branchId} />
      <p className="user-text text-sm font-semibold text-slate-900" dir="auto">{record}</p>
      {children}
      {action.failure && <p role="alert" dir="auto" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{action.failure}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <Button variant="secondary" data-discards onClick={onClose}>Close</Button>
        <Button variant={confirm.danger ? 'danger' : 'primary'} disabled={confirm.blocked} isLoading={action.busy} onClick={() => void action.run()}>{confirm.label}</Button>
      </div>
    </div>
  </GuardedModal>;
}

const requestLine = (request: SalesReturnRequest) => <><bdi>{request.orderNumber}</bdi> · <bdi>{request.customer?.name ?? 'Walk-in'}</bdi> · <bdi>{formatMoney(request.totalIncVat, request.currency)}</bdi></>;

/** The warehouses a request asks the goods to go back to. Lines for the shop floor say nothing. */
export function ReturnPlaces({ request }: { request: SalesReturnRequest }) {
  const lines = request.lines.filter((line) => line.warehouse);
  if (!lines.length) return null;
  return <ul aria-label="Goes back to / تعود إلى" className="space-y-1 text-xs text-slate-600">{lines.map((line, index) => <li key={index}>
    <bdi>{line.quantity} × {line.productName}</bdi> → <bdi className="font-semibold">{line.warehouse!.name}</bdi>
    {!line.warehouse!.isActive && request.status === 'PENDING' && <span className="text-amber-800"> (switched off: goes to the shop floor / غير مفعّل: تعود إلى أرض المحل)</span>}
  </li>)}</ul>;
}

export function ApproveReturnDialog({ request, onClose }: { request: SalesReturnRequest; onClose: () => void }) {
  const expired = request.approvalReasons.includes('WINDOW_EXPIRED');
  const [note, setNote] = useState('');
  const [override, setOverride] = useState(expired);
  const [overrideReason, setOverrideReason] = useState('');
  const [refundMethod, setRefundMethod] = useState(request.refundMethod);
  const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  const shortNote = note.trim().length > 0 && note.trim().length < 5;
  useDialogBranch(request.branchId);
  const approve = useReturnAction(() => salesReturnsApi.approve(request.id, {
    ...(note.trim() ? { reason: note.trim() } : {}),
    ...(override && overrideReason.trim() ? { windowOverrideReason: overrideReason.trim() } : {}),
    ...(refundMethod !== request.refundMethod ? { refundMethod } : {}),
    ...(refundMethod === 'CASH_OUT' && treasuryBoxId ? { treasuryBoxId } : {}),
  }), 'Return approved and posted / تمت الموافقة وتسجيل المرتجع', onClose);
  return <ActionModal title="Approve return / الموافقة على المرتجع" branchId={request.branchId} record={requestLine(request)} action={approve}
    confirm={{ label: 'Approve and post', blocked: shortNote || (override && overrideReason.trim().length < 5) }} onClose={onClose}>
    <p className="text-sm text-slate-600">The return is posted now: stock, debt and refund change together.</p>
    <ReturnPlaces request={request} />
    <label className="block text-sm font-medium">Refund / الاسترداد<select className="mt-1 block w-full rounded-md border border-slate-300 p-2" value={refundMethod} onChange={(event) => setRefundMethod(event.target.value as typeof refundMethod)}><option value="NONE">No payout — apply to balance / حسم من الرصيد</option><option value="CASH_OUT">Cash out / استرداد نقدي</option><option value="STORE_CREDIT">Store credit / رصيد للعميل</option></select></label>
    {refundMethod === 'CASH_OUT' && <DestinationField direction="refund" method="CASH" currency={request.currency} value={treasuryBoxId} onChange={setTreasuryBoxId} />}
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> The return window is over — allow it anyway / تجاوز مهلة الإرجاع</label>
    {override && <FormField label="Why is it allowed? / سبب التجاوز" required>{(field) => <Textarea {...field} userText value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />}</FormField>}
    <FormField label="Note (optional, 5+ letters) / ملاحظة" error={shortNote ? 'Write at least 5 letters, or leave it empty / ٥ أحرف على الأقل أو اتركها فارغة' : undefined}>{(field) => <Input {...field} userText value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>
  </ActionModal>;
}

export function RejectReturnDialog({ request, onClose }: { request: SalesReturnRequest; onClose: () => void }) {
  const [reason, setReason] = useState('');
  useDialogBranch(request.branchId);
  const reject = useReturnAction(() => salesReturnsApi.reject(request.id, { reason: reason.trim() }), 'Request rejected / تم رفض الطلب', onClose);
  return <ActionModal title="Reject return / رفض المرتجع" branchId={request.branchId} record={requestLine(request)} action={reject}
    confirm={{ label: 'Reject', danger: true, blocked: reason.trim().length < 5 }} onClose={onClose}>
    <p className="text-sm text-slate-600">Nothing changes in stock, debt or cash.</p>
    <FormField label="Reason / السبب" required>{(field) => <Textarea {...field} userText value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
  </ActionModal>;
}

export function ReverseReturnDialog({ salesReturn, onClose }: {
  salesReturn: { id: string; returnNumber: string; refundMethod: string; branchId?: string; totalIncVat: string; currency: Currency };
  onClose: () => void;
}) {
  const hasCash = salesReturn.refundMethod === 'CASH_OUT';
  const [reason, setReason] = useState('');
  const [recovered, setRecovered] = useState<'' | 'YES' | 'NO'>('');
  const [note, setNote] = useState('');
  useDialogBranch(salesReturn.branchId);
  const reverse = useReturnAction(() => salesReturnsApi.reverse(salesReturn.id, {
    reason: reason.trim(),
    ...(hasCash ? { cashRefundRecovered: recovered === 'YES', ...(note.trim() ? { cashRefundNote: note.trim() } : {}) } : {}),
  }), 'Return reversed / تم عكس المرتجع', onClose);
  const blocked = reason.trim().length < 5 || (hasCash && (!recovered || (recovered === 'NO' && note.trim().length < 5)));
  return <ActionModal title={`Reverse ${salesReturn.returnNumber} / عكس المرتجع`} branchId={salesReturn.branchId}
    record={<><bdi>{salesReturn.returnNumber}</bdi> · <bdi>{formatMoney(salesReturn.totalIncVat, salesReturn.currency)}</bdi></>}
    action={reverse} confirm={{ label: 'Reverse return', danger: true, blocked }} onClose={onClose}>
    <p className="text-sm text-slate-600">A reversal document is added; the return stays in history. The units leave stock again, the customer&apos;s debt comes back, and unspent store credit is cancelled.</p>
    {hasCash && <fieldset className="rounded-md border border-slate-200 p-3 text-sm"><legend className="px-1 font-semibold">Did the refunded cash come back? / هل تم استرجاع المبلغ؟</legend>
      <label className="flex gap-2"><input type="radio" name="cash-recovered" checked={recovered === 'YES'} onChange={() => setRecovered('YES')} /> Yes, it is back in the box / نعم</label>
      <label className="mt-1 flex gap-2"><input type="radio" name="cash-recovered" checked={recovered === 'NO'} onChange={() => setRecovered('NO')} /> No / كلا</label>
      {recovered === 'NO' && <FormField className="mt-2" label="Who holds it, and what was agreed? / لدى من المبلغ؟" required>{(field) => <Textarea {...field} userText value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>}
    </fieldset>}
    <FormField label="Reason / السبب" required>{(field) => <Textarea {...field} userText value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
  </ActionModal>;
}
