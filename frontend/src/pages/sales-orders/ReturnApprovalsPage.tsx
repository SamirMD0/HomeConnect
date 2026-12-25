import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, FileText, RotateCcw, Undo2, X } from 'lucide-react';
import { useContext, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import {
  Badge, Button, EmptyState, PageHeader, Pagination, SkeletonTable, Table, TablePanel, TableToolbar, Tabs, titleColumn, useListQuery,
  type BadgeTone, type Column,
} from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { BranchScopeContext } from '../../features/branches/scope/BranchScopeProvider';
import { headerForSelection } from '../../features/branches/scope/branch-scope-store';
import { BranchRowLabel } from '../../features/branches/scope/branch-ui';
import { formatMoney } from '../../features/customer-financial/utils/financial-format';
import { salesReturnsApi } from '../../features/sales-orders/api/sales-orders.api';
import { ApproveReturnDialog, RejectReturnDialog, ReturnPlaces, ReverseReturnDialog } from '../../features/sales-orders/components/ReturnActionDialogs';
import type { ReviewedSalesReturn, SalesReturnRequest } from '../../features/sales-orders/types/sales-orders.types';
import { APPROVAL_REASON_LABELS, REFUND_LABELS, shopDateTime } from '../../features/sales-orders/utils/return-labels';
import { CHECK_RETURNS, saveError } from '../../features/sales-orders/utils/sales-errors';
import { useAuth } from '../../hooks/useAuth';

const STATUS: Record<SalesReturnRequest['status'], { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Waiting / بانتظار الموافقة', tone: 'warning' },
  APPROVED: { label: 'Approved / موافق عليه', tone: 'success' },
  REJECTED: { label: 'Rejected / مرفوض', tone: 'danger' },
};

type Action = { kind: 'approve' | 'reject'; request: SalesReturnRequest } | { kind: 'reverse'; salesReturn: ReviewedSalesReturn } | null;

const link = 'font-semibold text-brand-700 hover:underline';
/** The longest thing in the row's text block decides whether it gets its own line. */
const longest = (...values: Array<string | null | undefined>) => values.reduce<string>((best, value) => ((value?.length ?? 0) > best.length ? value! : best), '');
const withCount = (label: string, waiting: number | undefined) => (waiting ? `${label} (${waiting})` : label);
const matches = (search: string, ...values: Array<string | null | undefined>) => values.some((value) => value?.toLocaleLowerCase().includes(search));

export function ReturnApprovalsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const client = useQueryClient();
  const selection = useContext(BranchScopeContext)?.selection;
  const list = useListQuery({
    listKey: 'sales-returns', userId: user?.id,
    scope: { branch: selection ? headerForSelection(selection) ?? undefined : undefined, role: user?.role },
    defaults: { filters: { tab: '', waiting: 'yes' } },
  });
  const { query } = list;
  // The dashboard counts both kinds, so the tab without work must not read as "nothing waits".
  const counts = useQuery({ queryKey: ['sales-returns', 'counts'], queryFn: salesReturnsApi.counts, enabled: isAdmin });
  // Until a tab is picked, open the one with work. Decided once, so finishing the work never moves the page.
  const [firstTab, setFirstTab] = useState<'requests' | 'posted' | null>(null);
  if (!firstTab && counts.data && !counts.isFetching) setFirstTab(!counts.data.pendingRequests && counts.data.awaitingReview ? 'posted' : 'requests');
  const tab = isAdmin && (query.filters.tab || firstTab) === 'posted' ? 'posted' : 'requests';
  const pendingOnly = query.filters.waiting !== 'no';
  const setFilter = (name: string, value: string) => list.update({ filters: { ...query.filters, [name]: value } });
  const [action, setAction] = useState<Action>(null);
  const requests = useQuery({ queryKey: ['sales-returns', 'requests', pendingOnly], queryFn: () => salesReturnsApi.requests(pendingOnly ? 'PENDING' : undefined) });
  const review = useQuery({ queryKey: ['sales-returns', 'review', pendingOnly], queryFn: () => salesReturnsApi.reviewList(pendingOnly ? 'PENDING_REVIEW' : undefined), enabled: isAdmin });
  const refresh = () => { void requests.refetch(); if (isAdmin) { void review.refetch(); void counts.refetch(); } };

  // Per return: a double click sends once, while another return can be marked during the refresh.
  const marking = useRef(new Set<string>());
  const [markingIds, setMarkingIds] = useState<string[]>([]);
  const markReviewed = useMutation({ mutationFn: (row: ReviewedSalesReturn) => salesReturnsApi.markReviewed(row.id) });
  const mark = async (row: ReviewedSalesReturn) => {
    if (marking.current.has(row.id)) return;
    marking.current.add(row.id);
    setMarkingIds([...marking.current]);
    try {
      await markReviewed.mutateAsync(row);
      toast.success('Marked as reviewed / تمت المراجعة');
    } catch (error) {
      toast.error(saveError(error, CHECK_RETURNS, 'Unable to mark it / تعذر التنفيذ'));
    } finally {
      await Promise.all([client.invalidateQueries({ queryKey: ['sales-returns'] }), client.invalidateQueries({ queryKey: ['dashboard'] })]);
      marking.current.delete(row.id);
      setMarkingIds([...marking.current]);
    }
  };

  const search = query.search.trim().toLocaleLowerCase();
  const requestRows = (requests.data ?? []).filter((row) => !search
    || matches(search, row.orderNumber, row.customer?.name, row.salesReturn?.returnNumber, row.requestedByName, ...row.lines.map((line) => line.productName)));
  const reviewRows = (review.data ?? []).filter((row) => !search
    || matches(search, row.returnNumber, row.salesOrder.orderNumber, row.customer?.name, row.processedByName, ...row.items.map((item) => item.productNameSnapshot)));
  const current = tab === 'posted' ? review : requests;
  const total = tab === 'posted' ? reviewRows.length : requestRows.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  list.clampPage(current.data ? totalPages : undefined);
  const paged = <T,>(rows: T[]) => rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);

  const panel = <div className="space-y-3">
    {current.isError && current.data && <RefreshFailed onRetry={refresh} />}
    <TablePanel
      toolbar={<TableToolbar
        search={{ value: query.search, onChange: (value) => list.update({ search: value }), placeholder: 'Search / بحث' }}
        actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pendingOnly} onChange={(event) => setFilter('waiting', event.target.checked ? 'yes' : 'no')} /> Only waiting / المنتظرة فقط</label>}
        onRefresh={refresh}
      />}
      footer={total ? <Pagination currentPage={query.page} totalPages={totalPages} onPageChange={list.setPage} pageSize={query.pageSize} onPageSizeChange={(pageSize) => list.update({ pageSize })} /> : undefined}
    >
      {current.isLoading ? <SkeletonTable rows={4} columns={6} />
        : current.isError && !current.data ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{tab === 'posted' ? 'Returns could not be loaded.' : 'Requests could not be loaded.'}<Button variant="link" onClick={refresh}>Retry</Button></div>
        : !total ? (search ? <EmptyState title="No matches / لا نتائج" description="Change or clear the search." />
          : tab === 'posted' ? <EmptyState title={pendingOnly ? 'Nothing to review / لا شيء للمراجعة' : 'No returns / لا مرتجعات'} description="Accountant returns appear here." />
          : <EmptyState title="No requests / لا طلبات" description={pendingOnly ? 'Nothing is waiting for approval.' : 'Return requests appear here.'} />)
        : tab === 'posted'
          ? <Table framed={false} data={paged(reviewRows)} keyExtractor={(row) => row.id} columns={reviewColumns}
              rowActionsLabel={(row) => `Actions for ${row.returnNumber}`}
              rowActions={(row) => [
                { label: 'View return', icon: Eye, to: `/sales-returns/${row.id}` },
                { label: 'View order', icon: FileText, to: `/sales-orders/${row.salesOrder.id}` },
                ...(!row.reversal && row.reviewStatus === 'PENDING_REVIEW' ? [{ label: 'Mark reviewed / مراجعة', icon: Check, disabled: markingIds.includes(row.id), onSelect: () => void mark(row) }] : []),
                ...(!row.reversal ? [{ label: 'Reverse / عكس', icon: Undo2, tone: 'danger' as const, onSelect: () => setAction({ kind: 'reverse' as const, salesReturn: row }) }] : []),
              ]} />
          : <Table framed={false} data={paged(requestRows)} keyExtractor={(row) => row.id} columns={requestColumns}
              rowActionsLabel={(row) => `Actions for ${row.orderNumber}`}
              rowActions={(row) => [
                ...(isAdmin && row.status === 'PENDING' ? [
                  { label: 'Approve / موافقة', icon: Check, tone: 'primary' as const, onSelect: () => setAction({ kind: 'approve' as const, request: row }) },
                  { label: 'Reject / رفض', icon: X, tone: 'danger' as const, onSelect: () => setAction({ kind: 'reject' as const, request: row }) },
                ] : []),
                { label: 'View order', icon: FileText, to: `/sales-orders/${row.salesOrderId}` },
                ...(row.salesReturn ? [{ label: 'View return', icon: Eye, to: `/sales-returns/${row.salesReturn.id}` }] : []),
              ]} />}
    </TablePanel>
  </div>;

  const close = () => setAction(null);
  return <div className="space-y-5">
    <PageHeader title="Returns / المرتجعات" description={isAdmin ? 'Requests waiting for you, and returns an accountant posted.' : 'Your return requests.'} icon={<RotateCcw />} />
    {isAdmin
      ? <Tabs label="Returns" value={tab} onChange={(id) => setFilter('tab', id)} tabs={[
          { id: 'requests', label: withCount('Return requests / طلبات الإرجاع', counts.data?.pendingRequests), content: panel },
          { id: 'posted', label: withCount('Posted by an accountant / سجّلها محاسب', counts.data?.awaitingReview), content: panel },
        ]} />
      : panel}
    {action?.kind === 'approve' && <ApproveReturnDialog request={action.request} onClose={close} />}
    {action?.kind === 'reject' && <RejectReturnDialog request={action.request} onClose={close} />}
    {action?.kind === 'reverse' && <ReverseReturnDialog salesReturn={action.salesReturn} onClose={close} />}
  </div>;
}

const requestColumns: Column<SalesReturnRequest>[] = [
  { header: 'Order / الطلب', accessor: (row) => <div className="space-y-1">
    <Link className={`${link} block`} to={`/sales-orders/${row.salesOrderId}`}><bdi dir="ltr" className="whitespace-nowrap">{row.orderNumber}</bdi></Link>
    <p className="text-xs text-slate-500"><span className="user-text" dir="auto">{row.requestedByName}</span><bdi className="block whitespace-nowrap">{shopDateTime(row.requestedAt)}</bdi></p>
    <BranchRowLabel branchId={row.branchId} />
  </div> },
  titleColumn<SalesReturnRequest>({
    header: 'Customer / الزبون',
    text: (row) => longest(row.customer?.name, row.reason, row.decisionReason, row.lines.map((line) => `${line.quantity} × ${line.productName}`).join(', ')),
    name: (row) => <div className="space-y-1">
      <p className="user-text font-semibold text-slate-900"><bdi>{row.customer?.name ?? 'Walk-in'}</bdi></p>
      <p className="user-text text-slate-700"><bdi>{row.lines.map((line) => `${line.quantity} × ${line.productName}`).join(', ')}</bdi></p>
      <ReturnPlaces request={row} />
      <p className="user-text text-slate-600"><bdi>{row.reason}</bdi></p>
      {row.approvalReasons.length > 0 && <ul className="flex flex-wrap gap-1">{row.approvalReasons.map((reason) => <li key={reason} className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-900">{APPROVAL_REASON_LABELS[reason]}</li>)}</ul>}
      {row.decisionReason && <p className="text-xs text-slate-600">Decision / القرار: <span className="user-text" dir="auto">{row.decisionReason}</span></p>}
    </div>,
  }),
  { header: 'Total / الإجمالي', align: 'end', accessor: (row) => <><bdi className="block whitespace-nowrap font-semibold">{formatMoney(row.totalIncVat, row.currency)}</bdi><span className="block text-xs text-slate-500">{REFUND_LABELS[row.refundMethod]}</span></> },
  { header: 'Status / الحالة', accessor: (row) => <div className="space-y-1">
    <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
    {row.status !== 'PENDING' && <p className="text-xs text-slate-600"><span className="user-text" dir="auto">{row.decidedByName}</span><bdi className="block whitespace-nowrap">{shopDateTime(row.decidedAt)}</bdi></p>}
    {row.salesReturn && <Link className={`${link} block text-xs`} to={`/sales-returns/${row.salesReturn.id}`}><bdi dir="ltr" className="whitespace-nowrap">{row.salesReturn.returnNumber}</bdi></Link>}
  </div> },
];

const reviewColumns: Column<ReviewedSalesReturn>[] = [
  { header: 'Return / المرتجع', accessor: (row) => <div className="space-y-1">
    <Link className={`${link} block`} to={`/sales-returns/${row.id}`}><bdi dir="ltr" className="whitespace-nowrap">{row.returnNumber}</bdi></Link>
    <Link className="block text-xs text-slate-500 hover:underline" to={`/sales-orders/${row.salesOrder.id}`}><bdi dir="ltr" className="whitespace-nowrap">{row.salesOrder.orderNumber}</bdi></Link>
    <p className="text-xs text-slate-500"><span className="user-text" dir="auto">{row.processedByName}</span><bdi className="block whitespace-nowrap">{shopDateTime(row.processedAt)}</bdi></p>
    <BranchRowLabel branchId={row.branchId} />
  </div> },
  titleColumn<ReviewedSalesReturn>({
    header: 'Customer / الزبون',
    text: (row) => longest(row.customer?.name, row.reason, row.items.map((item) => `${item.quantity} × ${item.productNameSnapshot}`).join(', ')),
    name: (row) => <div className="space-y-1">
      <p className="user-text font-semibold text-slate-900"><bdi>{row.customer?.name ?? 'Walk-in'}</bdi></p>
      <p className="user-text text-slate-700"><bdi>{row.items.map((item) => `${item.quantity} × ${item.productNameSnapshot}`).join(', ')}</bdi></p>
      <p className="user-text text-slate-600"><bdi>{row.reason}</bdi></p>
    </div>,
  }),
  { header: 'Total / الإجمالي', align: 'end', accessor: (row) => <div className="text-xs">
    <bdi className="block whitespace-nowrap text-sm font-semibold">{formatMoney(row.totalIncVat, row.currency)}</bdi>
    <p className="whitespace-nowrap">Off the debt: <bdi>{formatMoney(row.receivableReliefAmount, row.currency)}</bdi></p>
    <p className="whitespace-nowrap">Refunded: <bdi>{formatMoney(row.refundableAmount, row.currency)}</bdi></p>
    <p className="text-slate-500">{REFUND_LABELS[row.refundMethod]}</p>
  </div> },
  { header: 'Review / المراجعة', accessor: (row) => row.reversal
    ? <div className="space-y-1 text-xs">
        <Badge tone="danger">Reversed / معكوس</Badge>
        <Link className={`${link} block`} to={`/sales-returns/${row.reversal.id}`}><bdi dir="ltr" className="whitespace-nowrap">{row.reversal.returnNumber}</bdi></Link>
        <p className="text-slate-600"><span className="user-text" dir="auto">{row.reversal.processedByName}</span><bdi className="block whitespace-nowrap">{shopDateTime(row.reversal.processedAt)}</bdi></p>
      </div>
    : row.reviewStatus === 'REVIEWED'
      ? <div className="space-y-1 text-xs"><Badge tone="success">Reviewed / تمت المراجعة</Badge><p className="text-slate-600"><span className="user-text" dir="auto">{row.reviewedByName}</span><bdi className="block whitespace-nowrap">{shopDateTime(row.reviewedAt)}</bdi></p></div>
      : <Badge tone="warning">Waiting / بانتظار المراجعة</Badge> },
];
