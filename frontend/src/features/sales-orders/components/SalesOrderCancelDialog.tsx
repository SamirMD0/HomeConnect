import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button, SkeletonText } from '../../../components/ui';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { RecordBranchLine } from '../../branches/scope/branch-ui';
import { CHECK_ORDER, saveError } from '../utils/sales-errors';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { salesOrdersApi } from '../api/sales-orders.api';
import { useSalesOrderAction } from '../hooks/useSalesOrders';
import type { SalesOrderCancelPreview } from '../types/sales-orders.types';

/**
 * Admin-only cancel. Before the admin confirms it shows what the cancel
 * will do: which deducted stock comes back, and what happens to the linked
 * debt or installment plan. When money was already received the cancel is
 * refused and the admin is told to post a sales return instead.
 */
export function SalesOrderCancelDialog({ orderId, branchId, onClose, onOpenReturn }: { orderId: string; branchId?: string; onClose: () => void; onOpenReturn?: () => void }) {
  const preview = useQuery({ queryKey: ['sales-orders', orderId, 'cancel-preview'], queryFn: () => salesOrdersApi.cancelPreview(orderId) });
  const cancelMutation = useSalesOrderAction(salesOrdersApi.cancel, orderId);
  const [cancelLinked, setCancelLinked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const once = useSingleSubmit();
  const data = preview.data;
  const needsDecision = Boolean(data?.decisionRequired);
  const canConfirm = Boolean(data?.canCancel) && (!needsDecision || cancelLinked);

  const run = once(async () => {
    setFailure(null);
    try {
      await cancelMutation.mutateAsync({
        ...(needsDecision && cancelLinked ? { linkedFinancialAction: 'CANCEL_WITH_ORDER' as const } : {}),
      });
      toast.success('Sales order cancelled');
      onClose();
    } catch (error) {
      setFailure(saveError(error, CHECK_ORDER, 'Unable to cancel the sales order'));
    }
  });

  return <GuardedModal isOpen onClose={onClose} busy={cancelMutation.isPending} title="Cancel sale / إلغاء البيع">
    <RecordBranchLine branchId={branchId} />
    {preview.isError && !data
      ? <div role="alert" className="space-y-2 text-sm text-red-700"><p>Could not load what cancelling would do. / تعذّر تحميل ما سيفعله الإلغاء.</p><Button size="sm" variant="secondary" onClick={() => preview.refetch()}>Retry</Button></div>
      : !data ? <SkeletonText lines={4} /> : <div className="space-y-4">
        <StockSection preview={data} />
        <FinancialSection preview={data} cancelLinked={cancelLinked} setCancelLinked={setCancelLinked} />
        <DepositsSection preview={data} />
        {data.blockers.length > 0 && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-semibold">This sale cannot be cancelled / لا يمكن إلغاء هذا البيع</p>
          <ul className="mt-1 list-disc ps-5">{data.blockers.map((blocker) => <li key={blocker}><Bilingual text={blocker} /></li>)}</ul>
        </div>}
      </div>}
    {failure && <p role="alert" dir="auto" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{failure}</p>}
    <div className="mt-4 flex justify-end gap-2 border-t border-slate-200 pt-4">
      <Button variant="secondary" data-discards onClick={onClose}>Close</Button>
      {data?.suggestReturn && onOpenReturn
        ? <Button data-discards onClick={onOpenReturn}>Post a sales return / تسجيل مرتجع</Button>
        : <Button variant="danger" disabled={!canConfirm} isLoading={cancelMutation.isPending} onClick={run}>Cancel sale</Button>}
    </div>
  </GuardedModal>;
}

export function StockSection({ preview }: { preview: SalesOrderCancelPreview }) {
  if (!preview.stockToRestore.length) {
    return <p className="text-sm text-slate-600">No stock was deducted for this sale. / لم يُخصم مخزون لهذا البيع.</p>;
  }
  return <div>
    <p className="text-sm font-semibold text-slate-800">Stock that will be put back / المخزون الذي سيُعاد</p>
    <ul className="mt-1 space-y-1 text-sm">{preview.stockToRestore.map((line) =>
      <li key={line.fulfillmentId} className="flex justify-between gap-4"><span className="user-text" dir="auto">{line.productName}</span><span className="tabular-nums">+{line.quantity}</span></li>)}
    </ul>
  </div>;
}

function DepositsSection({ preview }: { preview: SalesOrderCancelPreview }) {
  if (!preview.canCancel || !preview.depositsToRelease?.length) return null;
  return <ul className="space-y-2 text-sm text-slate-700">{preview.depositsToRelease.map((deposit) => <li key={deposit.advanceId}>
    <Bilingual text={`The ${formatMoney(deposit.amount, deposit.currency)} deposit goes back to the customer's account, ready for another invoice or a refund. / يعود العربون إلى حساب الزبون، لفاتورة أخرى أو لرد المبلغ.`} />
  </li>)}</ul>;
}

export function FinancialSection({ preview, cancelLinked, setCancelLinked }: { preview: SalesOrderCancelPreview; cancelLinked: boolean; setCancelLinked: (value: boolean) => void }) {
  const linked = preview.linkedFinancial;
  if (!linked) return null;
  const kind = linked.type === 'DEBT'
    ? { en: 'debt', ar: 'الدين', arLinked: 'الدين المرتبط', arCancelled: 'الدين المرتبط ملغى مسبقاً' }
    : { en: 'installment plan', ar: 'خطة التقسيط', arLinked: 'خطة التقسيط المرتبطة', arCancelled: 'خطة التقسيط المرتبطة ملغاة مسبقاً' };
  if (linked.alreadyCancelled) {
    return <p className="text-sm text-slate-600">The linked {kind.en} is already cancelled. / {kind.arCancelled}.</p>;
  }
  return <div className="rounded-md border border-slate-200 p-3 text-sm">
    <p className="font-semibold text-slate-800" dir="ltr">Linked {kind.en}: {formatMoney(linked.amount, linked.currency)}</p>
    <p className="text-slate-600" dir="rtl">{kind.arLinked}</p>
    {linked.moneyReceived
      ? <p className="mt-1 text-red-700">Money was already received on it, so the sale cannot be cancelled. Post a sales return instead. / تم استلام مبلغ عليه، لذلك لا يمكن الإلغاء. سجّل مرتجع مبيعات بدلاً من ذلك.</p>
      : <label className="mt-2 flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={cancelLinked} onChange={(event) => setCancelLinked(event.target.checked)} />
        <span>Nothing was paid on it. Cancel the {kind.en} together with the sale.<br /><span dir="rtl">لم يُدفع شيء عليه. ألغِ {kind.ar} مع البيع.</span></span>
      </label>}
  </div>;
}

/** Server messages are "English / Arabic"; show each language on its own line and direction. */
export function Bilingual({ text }: { text: string }) {
  const [english, ...rest] = text.split(' / ');
  const arabic = rest.join(' / ');
  return <>
    <span dir="ltr" className="block">{english}</span>
    {arabic && <span dir="rtl" className="block">{arabic}</span>}
  </>;
}
