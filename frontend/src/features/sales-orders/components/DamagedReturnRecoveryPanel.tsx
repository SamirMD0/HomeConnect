import { useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Textarea } from '../../../components/ui';
import { useAuth } from '../../../hooks/useAuth';
import { useStockBranch } from '../../inventory/components/BranchStock';
import { salesReturnsApi } from '../api/sales-orders.api';
import type { SalesReturn } from '../types/sales-orders.types';
import { apiMessage } from './ReturnActionDialogs';

export function DamagedReturnRecoveryPanel({salesReturn}: {salesReturn: SalesReturn}) {
  const {user} = useAuth();
  const scope = useStockBranch();
  const [selected, setSelected] = useState<SalesReturn['items'][number] | null>(null);
  if (user?.role !== 'ADMIN' || salesReturn.reversal || salesReturn.reversesReturn) return null;
  const items = salesReturn.items.filter(item => ['DAMAGED', 'QUARANTINE'].includes(item.stockDisposition) && item.productId && item.salesOrderStockFulfillmentId && item.quantity > 0);
  if (!items.length) return null;
  const allowed = scope.canWrite && scope.branchId === salesReturn.branchId;
  return <section aria-label="Damaged returns" className="no-print mx-auto max-w-[210mm] rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="font-semibold text-slate-900">Damaged returns / <span lang="ar" dir="rtl">المرتجعات التالفة</span></h2>
    <p className="mt-1 text-sm text-slate-600">Put a repaired or checked item back on the shelf once, with a reason. / <span lang="ar" dir="rtl">أعد البضاعة بعد فحصها أو إصلاحها مرة واحدة مع تسجيل السبب.</span></p>
    {!allowed && <p role="status" className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-900">Select this return’s branch to change stock. All branches is for viewing. / <span lang="ar" dir="rtl">اختر فرع هذا المرتجع لتغيير المخزون. جميع الفروع للعرض فقط.</span></p>}
    <ul className="mt-3 divide-y divide-slate-100">{items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="font-medium"><bdi>{item.productNameSnapshot}</bdi> · <bdi>{item.quantity}</bdi></p><p className="text-xs text-slate-600">{item.stockDisposition === 'DAMAGED' ? 'Damaged / تالف' : 'Quarantined / معزول'}</p></div>{item.recoveredAt ? <p className="text-sm font-semibold text-emerald-800">Already returned to stock / <span lang="ar" dir="rtl">أُعيد إلى المخزون</span></p> : <Button variant="secondary" disabled={!allowed} onClick={() => setSelected(item)}>Return to stock / إعادة إلى المخزون</Button>}</li>)}</ul>
    {selected && <RecoveryDialog salesReturn={salesReturn} item={selected} allowed={allowed} onClose={() => setSelected(null)} />}
  </section>;
}

function RecoveryDialog({salesReturn, item, allowed, onClose}: {salesReturn: SalesReturn; item: SalesReturn['items'][number]; allowed: boolean; onClose: () => void}) {
  const client = useQueryClient();
  const formId = useId(), reasonId = useId(), errorId = useId();
  const [reason, setReason] = useState(''), [validation, setValidation] = useState('');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const action = useMutation({
    mutationFn: () => salesReturnsApi.returnToStock(salesReturn.id, item.id, reason.trim()),
    onSuccess: async updated => {
      client.setQueryData(['sales-returns', salesReturn.id], updated);
      await client.invalidateQueries();
      onClose();
    },
  });
  const error = validation || (action.isError ? apiMessage(action.error, 'Could not return stock. Try again. / تعذرت إعادة المخزون. أعد المحاولة.') : '');
  return <Modal isOpen onClose={() => {if (!action.isPending) onClose();}} title="Return to stock / إعادة إلى المخزون" footer={<><Button variant="secondary" disabled={action.isPending} onClick={onClose}>Cancel / إلغاء</Button><Button type="submit" form={formId} disabled={!allowed} isLoading={action.isPending}>Return to stock / إعادة إلى المخزون</Button></>}>
    <form id={formId} className="space-y-4" onSubmit={event => {event.preventDefault(); if (!allowed || action.isPending) return; if (!reason.trim()) {setValidation('Enter a reason / أدخل السبب'); reasonRef.current?.focus(); return;} setValidation(''); action.mutate();}}>
      <p className="text-sm text-slate-700"><bdi className="font-semibold">{item.productNameSnapshot}</bdi> · <bdi>{item.quantity}</bdi> units / وحدات</p>
      <p className="text-sm text-slate-600">The full returned quantity enters its original branch at the saved cost and reduces its damage loss. / <span lang="ar" dir="rtl">تعود الكمية كاملة إلى فرعها الأصلي بالتكلفة المحفوظة وتُخفض خسارة التلف.</span></p>
      <div><label htmlFor={reasonId} className="mb-1 block text-sm font-semibold">Reason / السبب</label><Textarea ref={reasonRef} id={reasonId} name="recoveryReason" userText required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} aria-invalid={Boolean(validation)} aria-describedby={error ? errorId : undefined} /></div>
      {error && <p id={errorId} role="alert" className="text-sm text-red-800">{error}</p>}
      {action.isPending && <p role="status" className="text-sm text-slate-600">Returning stock… / جارٍ إعادة المخزون…</p>}
    </form>
  </Modal>;
}
