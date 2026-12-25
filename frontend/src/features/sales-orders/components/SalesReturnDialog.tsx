import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useBusyLock } from '../../updates/UpdateBusyContext';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { Button, FormField, Input, Textarea } from '../../../components/ui';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { RecordBranchLine } from '../../branches/scope/branch-ui';
import { CHECK_ORDER, saveError } from '../utils/sales-errors';
import { useAuth } from '../../../hooks/useAuth';
import { useBusinessSettings } from '../../documents/hooks/useBusinessSettings';
import { salesOrdersApi } from '../api/sales-orders.api';
import type { SalesOrder, SalesReturnRefundMethod, SalesReturnStockDisposition } from '../types/sales-orders.types';
import { isReturnWindowExpired, returnLineBlocker, returnSubmitProblem } from '../utils/sales-return-form';
import { DestinationField } from '../../treasury/DestinationField';
import { PlaceError, PlaceField, SHOP_FLOOR_BILINGUAL, usePlaces } from '../../inventory/warehouses/places';

interface LineState {
  quantity: number;
  disposition: SalesReturnStockDisposition;
  conditionNote: string;
  /** Where a sellable item goes back to; absent for the shop floor. */
  warehouseId?: string;
}

/** A line added while the dialog is open has nothing picked yet. */
const BLANK_LINE: LineState = { quantity: 0, disposition: 'SELLABLE', conditionNote: '' };

export function SalesReturnDialog({ order, onClose }: { order: SalesOrder; onClose: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<Record<string, LineState>>(() => Object.fromEntries(
    order.items.map((item) => [item.id, BLANK_LINE])
  ));
  const [method, setMethod] = useState<SalesReturnRefundMethod>('NONE');
  const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  const [returnDeliveryFee, setReturnDeliveryFee] = useState(false);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const idempotencyKey = useMemo(() => `sales-return-${crypto.randomUUID()}`, []);
  const [failure, setFailure] = useState<string | null>(null);
  const once = useSingleSubmit();
  const lineOf = (id: string) => lines[id] ?? BLANK_LINE;
  const setLine = (id: string, patch: Partial<LineState>) => setLines((current) => ({ ...current, [id]: { ...(current[id] ?? BLANK_LINE), ...patch } }));
  const settings = useBusinessSettings();
  useBusyLock('sales-return-in-progress', true, 'Sales return in progress');
  const windowExpired = isReturnWindowExpired(order, settings.data?.returnWindowDays);
  const overrideActive = isAdmin && windowExpired && override;
  const selectedItems = order.items.filter((item) => lineOf(item.id).quantity > 0 && !returnLineBlocker(item));
  const places = usePlaces(order.branchId);
  const restocked = selectedItems.filter((item) => lineOf(item.id).disposition === 'SELLABLE');
  const placeUnknown = restocked.length > 0 && (places.blocked || restocked.some((item) => places.gone(lineOf(item.id).warehouseId)));
  const submitProblem = returnSubmitProblem({
    selectedQuantity: selectedItems.reduce((total, item) => total + lineOf(item.id).quantity, 0),
    reason, password, needsPassword: !isAdmin, override: overrideActive, overrideReason,
  });
  const mutation = useMutation({
    mutationFn: () => salesOrdersApi.returnOrder(order.id, {
      idempotencyKey,
      items: selectedItems.map((item) => ({
        salesOrderItemId: item.id,
        quantity: lineOf(item.id).quantity,
        stockDisposition: lineOf(item.id).disposition,
        conditionNote: lineOf(item.id).conditionNote || null,
        ...(lineOf(item.id).disposition === 'SELLABLE' && lineOf(item.id).warehouseId && { warehouseId: lineOf(item.id).warehouseId }),
      })),
      returnDeliveryFee,
      refundMethod: method,
      ...(method === 'CASH_OUT' && treasuryBoxId ? { treasuryBoxId } : {}),
      reason,
      overrideReturnWindow: overrideActive,
      windowOverrideReason: overrideActive ? overrideReason : null,
      ...(isAdmin ? {} : { accountPassword: password }),
    }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries();
      if ('requested' in result) {
        toast.success('Sent to an admin for approval / أُرسل للموافقة');
        onClose();
        return;
      }
      toast.success('Return posted / تم تسجيل المرتجع');
      navigate(`/sales-returns/${result.posted.id}`);
    },
    // It may have gone through: show what the server has now.
    onError: () => { void queryClient.invalidateQueries(); },
  });
  const submit = () => once(async () => {
    setFailure(null);
    try {
      await mutation.mutateAsync();
    } catch (error) {
      setFailure(saveError(error, CHECK_ORDER, 'Unable to post return / تعذر تسجيل المرتجع'));
    }
  })();
  const deliveryAlreadyReturned = (order.returns ?? []).some((item) => item.deliveryReturned && !item.reversesReturnId && !item.reversal);

  return <GuardedModal isOpen onClose={onClose} busy={mutation.isPending} title="Sales return / مرتجع مبيعات">
    <div className="space-y-5">
      <RecordBranchLine branchId={order.branchId} />
      <p className="user-text text-sm font-semibold text-slate-900" dir="auto"><bdi>{order.orderNumber}</bdi> · <bdi>{order.customer?.name ?? 'Walk-in'}</bdi> · <bdi>{order.currency}</bdi></p>
      {!isAdmin && <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">{user?.role === 'ACCOUNTANT' ? 'Within 2 days of delivery, for sellable items and within your limits, this posts now. Otherwise it waits for an admin. / يُسجَّل فوراً ضمن الحدود، وإلا ينتظر موافقة المسؤول.' : 'This is a request. Nothing changes until an admin approves it. / هذا طلب، ولا يتغير شيء قبل موافقة المسؤول.'}</p>}
      <p className="text-sm text-slate-600">Select quantities and conditions. The server derives every amount from the original invoice snapshots.</p>
      {order.items.filter((item) => (item.remainingReturnableQuantity ?? item.quantity) > 0).map((item) => <div key={item.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2"><p className="user-text font-semibold" dir="auto">{item.productNameSnapshot}</p><p className="text-xs text-slate-500">Remaining / المتبقي: {item.remainingReturnableQuantity ?? item.quantity}</p></div>
        {returnLineBlocker(item) && <p role="alert" className="rounded-md bg-amber-50 p-2 text-sm text-amber-900 sm:col-span-2">{returnLineBlocker(item)}</p>}
        <FormField label="Return quantity / كمية الإرجاع">{(field) => <Input {...field} type="number" disabled={Boolean(returnLineBlocker(item))} min={0} max={item.remainingReturnableQuantity ?? item.quantity} value={lineOf(item.id).quantity} onChange={(event) => setLine(item.id, { quantity: Number(event.target.value) })} />}</FormField>
        <label className="text-sm font-medium">Disposition / الحالة<select className="mt-1 block w-full rounded-md border border-slate-300 p-2" value={lineOf(item.id).disposition} onChange={(event) => setLine(item.id, { disposition: event.target.value as SalesReturnStockDisposition })}><option value="SELLABLE">Sellable / صالح للبيع</option><option value="DAMAGED">Damaged / تالف</option><option value="QUARANTINE">Quarantine / قيد الفحص</option></select></label>
        <FormField className="sm:col-span-2" label="Condition note / ملاحظة الحالة">{(field) => <Input {...field} userText value={lineOf(item.id).conditionNote} onChange={(event) => setLine(item.id, { conditionNote: event.target.value })} />}</FormField>
        {lineOf(item.id).disposition === 'SELLABLE' && lineOf(item.id).quantity > 0 && (places.has || places.gone(lineOf(item.id).warehouseId)) && <PlaceField className="sm:col-span-2" label="Goes back to / تعود إلى" floorLabel={SHOP_FLOOR_BILINGUAL} places={places} value={lineOf(item.id).warehouseId ?? ''} onChange={(warehouseId) => setLine(item.id, { warehouseId: warehouseId || undefined })} />}
      </div>)}
      <label className="block text-sm font-medium">Refund destination / وجهة الاسترداد<select className="mt-1 block w-full rounded-md border border-slate-300 p-2" value={method} onChange={(event) => setMethod(event.target.value as SalesReturnRefundMethod)}><option value="NONE">No payout — apply to outstanding / حسم من الرصيد</option><option value="CASH_OUT">Cash out / استرداد نقدي</option><option value="STORE_CREDIT">Store credit / رصيد للعميل</option></select></label>
      {method === 'CASH_OUT' && <DestinationField direction="refund" method="CASH" currency={order.currency} value={treasuryBoxId} onChange={setTreasuryBoxId} />}
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={deliveryAlreadyReturned || Number(order.deliveryFee) === 0} checked={returnDeliveryFee} onChange={(event) => setReturnDeliveryFee(event.target.checked)} /> Return original delivery fee / إرجاع رسم التوصيل</label>
      {isAdmin && windowExpired && <label className="flex gap-2 text-sm"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Return window expired — admin override / انتهت مهلة الإرجاع — تجاوز المسؤول</label>}
      {overrideActive && <FormField label="Override reason / سبب التجاوز" required>{(field) => <Textarea {...field} userText value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />}</FormField>}
      <FormField label="Return reason / سبب الإرجاع" required>{(field) => <Textarea {...field} userText value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
      {!isAdmin && <FormField label="Account password / كلمة مرور الحساب" required>{(field) => <Input {...field} type="password" value={password} onChange={(event) => setPassword(event.target.value)} />}</FormField>}
      {restocked.length > 0 && <PlaceError places={places} bilingual />}
      {submitProblem && <p className="text-sm text-slate-500">{submitProblem}</p>}
      {failure && <p role="alert" dir="auto" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{failure}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><Button variant="secondary" data-discards onClick={onClose}>Cancel</Button><Button isLoading={mutation.isPending} disabled={Boolean(submitProblem) || placeUnknown} title={submitProblem ?? undefined} onClick={() => void submit()}>{isAdmin ? 'Post return / تسجيل المرتجع' : user?.role === 'ACCOUNTANT' ? 'Submit return / إرسال المرتجع' : 'Request return / طلب إرجاع'}</Button></div>
    </div>
  </GuardedModal>;
}
