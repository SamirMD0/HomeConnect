import { useMutation, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button, FormField, Input, Modal, Textarea } from '../../../components/ui';
import { salesReturnsApi } from '../api/sales-orders.api';
import type { SalesReturnRequest } from '../types/sales-orders.types';

export function apiMessage(error: unknown, fallback: string): string {
  return (axios.isAxiosError(error) && error.response?.data?.error?.message) || fallback;
}

/** Runs a returns action, refreshes every figure it may have changed, and reports the result. */
function useReturnAction(action: () => Promise<unknown>, done: string, onClose: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: async () => { await client.invalidateQueries(); toast.success(done); onClose(); },
    onError: (error) => toast.error(apiMessage(error, 'The action failed / تعذر تنفيذ الإجراء')),
  });
}

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <FormField label="Account password / كلمة مرور الحساب" required>{(field) => <Input {...field} type="password" autoComplete="current-password" value={value} onChange={(event) => onChange(event.target.value)} />}</FormField>;
}

export function ApproveReturnDialog({ request, onClose }: { request: SalesReturnRequest; onClose: () => void }) {
  const expired = request.approvalReasons.includes('WINDOW_EXPIRED');
  const [note, setNote] = useState('');
  const [override, setOverride] = useState(expired);
  const [overrideReason, setOverrideReason] = useState('');
  const [refundMethod, setRefundMethod] = useState(request.refundMethod);
  const [password, setPassword] = useState('');
  const approve = useReturnAction(() => salesReturnsApi.approve(request.id, {
    accountPassword: password,
    ...(note.trim() ? { reason: note.trim() } : {}),
    ...(override && overrideReason.trim() ? { windowOverrideReason: overrideReason.trim() } : {}),
    ...(refundMethod !== request.refundMethod ? { refundMethod } : {}),
  }), 'Return approved and posted / تمت الموافقة وتسجيل المرتجع', onClose);
  const blocked = !password || (override && overrideReason.trim().length < 5);
  return <Modal isOpen onClose={onClose} title="Approve return / الموافقة على المرتجع" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button disabled={blocked} isLoading={approve.isPending} onClick={() => approve.mutate()}>Approve and post</Button></>}>
    <div className="space-y-4">
      <p className="text-sm text-slate-600">The return is posted now: stock, debt and refund change together.</p>
      <label className="block text-sm font-medium">Refund / الاسترداد<select className="mt-1 block w-full rounded-md border border-slate-300 p-2" value={refundMethod} onChange={(event) => setRefundMethod(event.target.value as typeof refundMethod)}><option value="NONE">No payout — apply to balance / حسم من الرصيد</option><option value="CASH_OUT">Cash out / استرداد نقدي</option><option value="STORE_CREDIT">Store credit / رصيد للعميل</option></select></label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> The return window is over — allow it anyway / تجاوز مهلة الإرجاع</label>
      {override && <FormField label="Why is it allowed? / سبب التجاوز" required>{(field) => <Textarea {...field} userText value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />}</FormField>}
      <FormField label="Note (optional, 5+ letters) / ملاحظة">{(field) => <Input {...field} userText value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>
      <PasswordField value={password} onChange={setPassword} />
    </div>
  </Modal>;
}

export function RejectReturnDialog({ request, onClose }: { request: SalesReturnRequest; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const reject = useReturnAction(() => salesReturnsApi.reject(request.id, { accountPassword: password, reason: reason.trim() }), 'Request rejected / تم رفض الطلب', onClose);
  return <Modal isOpen onClose={onClose} title="Reject return / رفض المرتجع" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="danger" disabled={!password || reason.trim().length < 5} isLoading={reject.isPending} onClick={() => reject.mutate()}>Reject</Button></>}>
    <div className="space-y-4">
      <p className="text-sm text-slate-600">Nothing changes in stock, debt or cash.</p>
      <FormField label="Reason / السبب" required>{(field) => <Textarea {...field} userText value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
      <PasswordField value={password} onChange={setPassword} />
    </div>
  </Modal>;
}

export function ReverseReturnDialog({ salesReturn, onClose }: { salesReturn: { id: string; returnNumber: string; refundMethod: string }; onClose: () => void }) {
  const hasCash = salesReturn.refundMethod === 'CASH_OUT';
  const [reason, setReason] = useState('');
  const [recovered, setRecovered] = useState<'' | 'YES' | 'NO'>('');
  const [note, setNote] = useState('');
  const [password, setPassword] = useState('');
  const reverse = useReturnAction(() => salesReturnsApi.reverse(salesReturn.id, {
    accountPassword: password, reason: reason.trim(),
    ...(hasCash ? { cashRefundRecovered: recovered === 'YES', ...(note.trim() ? { cashRefundNote: note.trim() } : {}) } : {}),
  }), 'Return reversed / تم عكس المرتجع', onClose);
  const blocked = !password || reason.trim().length < 5 || (hasCash && (!recovered || (recovered === 'NO' && note.trim().length < 5)));
  return <Modal isOpen onClose={onClose} title={`Reverse ${salesReturn.returnNumber} / عكس المرتجع`} footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="danger" disabled={blocked} isLoading={reverse.isPending} onClick={() => reverse.mutate()}>Reverse return</Button></>}>
    <div className="space-y-4">
      <p className="text-sm text-slate-600">A reversal document is added; the return stays in history. The units leave stock again, the customer&apos;s debt comes back, and unspent store credit is cancelled.</p>
      {hasCash && <fieldset className="rounded-md border border-slate-200 p-3 text-sm"><legend className="px-1 font-semibold">Did the refunded cash come back? / هل تم استرجاع المبلغ؟</legend>
        <label className="flex gap-2"><input type="radio" name="cash-recovered" checked={recovered === 'YES'} onChange={() => setRecovered('YES')} /> Yes, it is back in the box / نعم</label>
        <label className="mt-1 flex gap-2"><input type="radio" name="cash-recovered" checked={recovered === 'NO'} onChange={() => setRecovered('NO')} /> No / كلا</label>
        {recovered === 'NO' && <FormField className="mt-2" label="Who holds it, and what was agreed? / لدى من المبلغ؟" required>{(field) => <Textarea {...field} userText value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>}
      </fieldset>}
      <FormField label="Reason / السبب" required>{(field) => <Textarea {...field} userText value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
      <PasswordField value={password} onChange={setPassword} />
    </div>
  </Modal>;
}
