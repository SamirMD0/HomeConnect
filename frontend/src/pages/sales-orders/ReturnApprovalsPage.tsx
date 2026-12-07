import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { Button, Card, CardHeader, EmptyState, PageHeader, SkeletonText } from '../../components/ui';
import { formatMoney } from '../../features/customer-financial/utils/financial-format';
import { salesReturnsApi } from '../../features/sales-orders/api/sales-orders.api';
import { apiMessage, ApproveReturnDialog, RejectReturnDialog, ReverseReturnDialog } from '../../features/sales-orders/components/ReturnActionDialogs';
import type { ReturnApprovalReason, ReviewedSalesReturn, SalesReturnRequest } from '../../features/sales-orders/types/sales-orders.types';
import { useAuth } from '../../hooks/useAuth';

export const APPROVAL_REASON_LABELS: Record<ReturnApprovalReason, string> = {
  EMPLOYEE: 'Employee return / مرتجع موظف',
  NO_DELIVERY_DATE: 'No delivery date / بدون تاريخ تسليم',
  AFTER_TWO_DAYS: 'More than 2 days after delivery / بعد أكثر من يومين',
  WINDOW_EXPIRED: 'Return window is over / انتهت المهلة',
  DAMAGED_OR_QUARANTINE: 'Damaged or under check / تالف أو قيد الفحص',
  OVER_RETURN_LIMIT: 'Above the per-return limit / فوق حد المرتجع',
  OVER_DAILY_LIMIT: 'Above the daily limit / فوق الحد اليومي',
};
const REFUND_LABELS = { NONE: 'Applied to balance / حسم من الرصيد', CASH_OUT: 'Cash / نقداً', STORE_CREDIT: 'Store credit / رصيد' } as const;
const STATUS_LABELS = { PENDING: 'Waiting / بانتظار الموافقة', APPROVED: 'Approved / موافق عليه', REJECTED: 'Rejected / مرفوض' } as const;

type Action = { kind: 'approve' | 'reject'; request: SalesReturnRequest } | { kind: 'reverse'; salesReturn: ReviewedSalesReturn } | null;

export function ReturnApprovalsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const client = useQueryClient();
  const [pendingOnly, setPendingOnly] = useState(true);
  const [action, setAction] = useState<Action>(null);
  const requests = useQuery({ queryKey: ['sales-returns', 'requests', pendingOnly], queryFn: () => salesReturnsApi.requests(pendingOnly ? 'PENDING' : undefined) });
  const review = useQuery({ queryKey: ['sales-returns', 'review', pendingOnly], queryFn: () => salesReturnsApi.reviewList(pendingOnly ? 'PENDING_REVIEW' : undefined), enabled: isAdmin });
  const markReviewed = useMutation({
    mutationFn: salesReturnsApi.markReviewed,
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['sales-returns'] }), client.invalidateQueries({ queryKey: ['dashboard'] })]); toast.success('Marked as reviewed / تمت المراجعة'); },
    onError: (error) => toast.error(apiMessage(error, 'Unable to mark it / تعذر التنفيذ')),
  });
  const close = () => setAction(null);

  return <div className="space-y-6">
    <PageHeader title="Returns / المرتجعات" description={isAdmin ? 'Requests waiting for you, and returns an accountant posted.' : 'Your return requests.'} icon={<RotateCcw />}
      actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pendingOnly} onChange={(event) => setPendingOnly(event.target.checked)} /> Only waiting / المنتظرة فقط</label>} />
    <Card>
      <CardHeader title="Return requests / طلبات الإرجاع" />
      {requests.isLoading ? <SkeletonText lines={4} /> : requests.isError ? <p role="alert" className="text-sm text-red-700">Requests could not be loaded.</p>
        : !requests.data?.length ? <EmptyState title="No requests / لا طلبات" description="Nothing is waiting for approval." />
          : <ul className="divide-y divide-slate-100">{requests.data.map((request) => <RequestRow key={request.id} request={request} isAdmin={isAdmin} onAction={(kind) => setAction({ kind, request })} />)}</ul>}
    </Card>
    {isAdmin && <Card>
      <CardHeader title="Posted by an accountant / سجّلها محاسب" />
      {review.isLoading ? <SkeletonText lines={4} /> : review.isError ? <p role="alert" className="text-sm text-red-700">Returns could not be loaded.</p>
        : !review.data?.length ? <EmptyState title="Nothing to review / لا شيء للمراجعة" description="Accountant returns appear here." />
          : <ul className="divide-y divide-slate-100">{review.data.map((row) => <ReviewRow key={row.id} row={row} busy={markReviewed.isPending} onReviewed={() => markReviewed.mutate(row.id)} onReverse={() => setAction({ kind: 'reverse', salesReturn: row })} />)}</ul>}
    </Card>}
    {action?.kind === 'approve' && <ApproveReturnDialog request={action.request} onClose={close} />}
    {action?.kind === 'reject' && <RejectReturnDialog request={action.request} onClose={close} />}
    {action?.kind === 'reverse' && <ReverseReturnDialog salesReturn={action.salesReturn} onClose={close} />}
  </div>;
}

export function RequestRow({ request, isAdmin, onAction }: { request: SalesReturnRequest; isAdmin: boolean; onAction: (kind: 'approve' | 'reject') => void }) {
  return <li className="flex flex-wrap items-start justify-between gap-4 py-4 text-sm">
    <div className="min-w-0 space-y-1">
      <p className="font-semibold"><Link className="text-brand-700" to={`/sales-orders/${request.salesOrderId}`}>{request.orderNumber}</Link> · <span className="user-text" dir="auto">{request.customer?.name ?? 'Walk-in'}</span> · {formatMoney(request.totalIncVat, request.currency)}</p>
      <p className="user-text text-slate-700" dir="auto">{request.lines.map((line) => `${line.quantity} × ${line.productName}`).join(', ')}</p>
      <p className="user-text text-slate-600" dir="auto">{request.reason}</p>
      <p className="text-xs text-slate-500">{request.requestedByName} · {new Date(request.requestedAt).toLocaleString('en-GB')} · {REFUND_LABELS[request.refundMethod]}</p>
      <ul className="flex flex-wrap gap-2">{request.approvalReasons.map((reason) => <li key={reason} className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-900">{APPROVAL_REASON_LABELS[reason]}</li>)}</ul>
      {request.status !== 'PENDING' && <p className="text-xs text-slate-600">{STATUS_LABELS[request.status]} · {request.decidedByName}{request.decisionReason && <> · <span className="user-text" dir="auto">{request.decisionReason}</span></>}{request.salesReturn && <> · <Link className="text-brand-700" to={`/sales-returns/${request.salesReturn.id}`}>{request.salesReturn.returnNumber}</Link></>}</p>}
    </div>
    {request.status === 'PENDING' && (isAdmin
      ? <div className="flex gap-2"><Button size="sm" onClick={() => onAction('approve')}>Approve / موافقة</Button><Button size="sm" variant="danger" onClick={() => onAction('reject')}>Reject / رفض</Button></div>
      : <span className="text-xs font-semibold text-amber-800">{STATUS_LABELS.PENDING}</span>)}
  </li>;
}

export function ReviewRow({ row, busy, onReviewed, onReverse }: { row: ReviewedSalesReturn; busy: boolean; onReviewed: () => void; onReverse: () => void }) {
  return <li className="flex flex-wrap items-start justify-between gap-4 py-4 text-sm">
    <div className="min-w-0 space-y-1">
      <p className="font-semibold"><Link className="text-brand-700" to={`/sales-returns/${row.id}`}>{row.returnNumber}</Link> · <span className="user-text" dir="auto">{row.customer?.name ?? 'Walk-in'}</span> · {formatMoney(row.totalIncVat, row.currency)}</p>
      <p className="user-text text-slate-700" dir="auto">{row.items.map((item) => `${item.quantity} × ${item.productNameSnapshot}`).join(', ')}</p>
      <p className="text-xs text-slate-600">Off the debt: <bdi>{formatMoney(row.receivableReliefAmount, row.currency)}</bdi> · Refunded: <bdi>{formatMoney(row.refundableAmount, row.currency)}</bdi> · <bdi>{REFUND_LABELS[row.refundMethod]}</bdi></p>
      <p className="user-text text-slate-600" dir="auto">{row.reason}</p>
      <p className="text-xs text-slate-500">{row.processedByName} · {new Date(row.processedAt).toLocaleString('en-GB')}</p>
      {row.reversal
        ? <p className="text-xs font-semibold text-red-700">Reversed / معكوس: <Link to={`/sales-returns/${row.reversal.id}`}>{row.reversal.returnNumber}</Link> · {row.reversal.processedByName}</p>
        : row.reviewStatus === 'REVIEWED' && <p className="text-xs text-emerald-700">Reviewed / تمت المراجعة · {row.reviewedByName}</p>}
    </div>
    {!row.reversal && <div className="flex gap-2">
      {row.reviewStatus === 'PENDING_REVIEW' && <Button size="sm" variant="secondary" disabled={busy} onClick={onReviewed}>Mark reviewed / مراجعة</Button>}
      <Button size="sm" variant="danger" onClick={onReverse}>Reverse / عكس</Button>
    </div>}
  </li>;
}
