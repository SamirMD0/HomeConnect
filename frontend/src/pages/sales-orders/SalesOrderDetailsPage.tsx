import { CreditLimitWarning, useCreditLimitWarning } from '../../features/customer-financial/components/CreditLimitWarning';
import { useRef, useState } from 'react';
import { Edit3, FileText, History, Plus, RotateCcw, Trash2, Truck, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, CardHeader, DetailHeader, EmptyState, FormField, Input, SkeletonText, Textarea, buttonClasses } from '../../components/ui';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { formatBusinessDate, formatMoney } from '../../features/customer-financial/utils/financial-format';
import { salesOrdersApi } from '../../features/sales-orders/api/sales-orders.api';
import { DeliveryCard } from '../../features/sales-orders/components/DeliveryCard';
import { PaymentSummaryCard } from '../../features/sales-orders/components/PaymentSummaryCard';
import { ProductLinePicker } from '../../features/sales-orders/components/ProductLinePicker';
import { SalesOrderAuditList } from '../../features/sales-orders/components/SalesOrderAuditList';
import { SalesOrderInventoryPanel } from '../../features/sales-orders/components/SalesOrderInventoryPanel';
import { OrderReturns } from '../../features/sales-orders/components/OrderReturns';
import { SalesReturnDialog } from '../../features/sales-orders/components/SalesReturnDialog';
import { SalesOrderCancelDialog } from '../../features/sales-orders/components/SalesOrderCancelDialog';
import { SalesOrderStatusChip } from '../../features/sales-orders/components/SalesOrderStatusChip';
import { emptySalesLine } from '../../features/sales-orders/components/SalesOrderItemsEditor';
import { useSalesOrder, useSalesOrderAction, useUpdateSalesOrder } from '../../features/sales-orders/hooks/useSalesOrders';
import type { SalesOrder, SalesOrderItem, SalesOrderLineInput } from '../../features/sales-orders/types/sales-orders.types';
import { FULFILLMENT_STATUS_LABELS, SALES_CHANNEL_LABELS, SETTLEMENT_LABELS } from '../../features/sales-orders/utils/sales-order-labels';
import { CHECK_ORDER, saveError } from '../../features/sales-orders/utils/sales-errors';
import { NEXT_FULFILLMENT_STATUS } from '../../features/sales-orders/utils/sales-order-status';
import { useAuth } from '../../hooks/useAuth';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { isRecordGone } from '../../lib/record-gone';

type Dialog = 'cancel' | 'restore' | 'return' | 'debt' | 'installment' | 'unlink' | 'payment' | 'edit-details' | 'add-item' | 'edit-item' | 'remove-item' | null;

export function SalesOrderDetailsPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const orderQuery = useSalesOrder(id);
  useRecordBranch(branchIdOf(orderQuery.data));
  const credit = useCreditLimitWarning();
  const receiptKey = useRef(crypto.randomUUID());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [selectedItem, setSelectedItem] = useState<SalesOrderItem | null>(null);
  const [reason, setReason] = useState('');
  const [belowMinimum, setBelowMinimum] = useState(false);
  const [dueDate, setDueDate] = useState(''); const [count, setCount] = useState(3);
  const [paidAmount, setPaidAmount] = useState('0.00'); const [notes, setNotes] = useState('');
  const [line, setLine] = useState<SalesOrderLineInput>(emptySalesLine());
  const [failure, setFailure] = useState<string | null>(null);
  const runOnce = useSingleSubmit();
  const advanceOnce = useSingleSubmit();
  const statusMutation = useSalesOrderAction(salesOrdersApi.status, id);
  const restoreMutation = useSalesOrderAction(salesOrdersApi.restore, id);
  const debtMutation = useSalesOrderAction(salesOrdersApi.createDebt, id);
  const installmentMutation = useSalesOrderAction(salesOrdersApi.createInstallmentPlan, id);
  const unlinkMutation = useSalesOrderAction(salesOrdersApi.unlinkFinancial, id);
  const paymentMutation = useSalesOrderAction(salesOrdersApi.payment, id);
  const updateMutation = useUpdateSalesOrder(id);
  const addItemMutation = useSalesOrderAction((orderId, input: object) => salesOrdersApi.addItem(orderId, input), id);
  const itemMutation = useSalesOrderAction((_orderId, input: { itemId: string; data: object }) => salesOrdersApi.updateItem(id, input.itemId, input.data), id);
  const removeItemMutation = useSalesOrderAction((_orderId, input: { itemId: string; data: object }) => salesOrdersApi.removeItem(id, input.itemId, input.data), id);

  if (orderQuery.isLoading) return <Card><SkeletonText lines={8} /></Card>;
  const gone = isRecordGone(orderQuery.error);
  if (gone || !orderQuery.data) return <EmptyState
    title={gone || !orderQuery.isError ? 'Sales order not found' : 'Could not load the sales order'}
    description={gone || !orderQuery.isError ? 'It may have been removed, or it belongs to another branch.' : 'Check the connection and try again.'}
    action={<div className="flex gap-2">{!gone && <Button onClick={() => orderQuery.refetch()}>Retry</Button>}<Link to="/sales-orders" className={buttonClasses('secondary')}>Back to orders</Link></div>}
  />;
  const order = orderQuery.data;
  const isFinal = ['PARTIALLY_RETURNED', 'CANCELLED', 'RETURNED'].includes(order.fulfillmentStatus);
  const canEditItems = !isFinal && (order.fulfillmentStatus === 'DRAFT' || isAdmin);
  const next = order.salesChannel === 'SHOP_DIRECT' && order.fulfillmentStatus === 'CONFIRMED' ? 'DELIVERED' : NEXT_FULFILLMENT_STATUS[order.fulfillmentStatus];
  const close = () => { credit.reset(); receiptKey.current = crypto.randomUUID(); setDialog(null); setReason(''); setBelowMinimum(false); setDueDate(''); setSelectedItem(null); setLine(emptySalesLine()); setFailure(null); };
  // Wrapped when pressed, not while rendering: the save reads the receipt key ref.
  const run = () => runOnce(async () => {
    setFailure(null);
    try {
      if (dialog === 'restore') await restoreMutation.mutateAsync({ status: 'CONFIRMED', reason });
      if (dialog === 'debt') await debtMutation.mutateAsync({ dueDate, ...credit.payload });
      if (dialog === 'installment') await installmentMutation.mutateAsync({ startDate: dueDate, installmentCount: count, frequency: 'MONTHLY' });
      if (dialog === 'unlink') await unlinkMutation.mutateAsync({ reason });
      if (dialog === 'payment') await paymentMutation.mutateAsync({ idempotencyKey: receiptKey.current, paidAmount, debtDueDate: dueDate || null, reason, ...credit.payload });
      if (dialog === 'edit-details') await updateMutation.mutateAsync({ notes: notes || null });
      if (dialog === 'add-item') await addItemMutation.mutateAsync({ ...line, ...(isAdmin && { confirmBelowMinimumPrice: belowMinimum }), ...credit.payload, ...(dueDate ? { debtDueDate: dueDate } : {}), ...(order.fulfillmentStatus !== 'DRAFT' ? { reason } : isAdmin && reason.trim() ? { reason: reason.trim() } : {}), ...credit.payload });
      if (dialog === 'edit-item' && selectedItem) await itemMutation.mutateAsync({ itemId: selectedItem.id, data: { ...line, ...(isAdmin && { confirmBelowMinimumPrice: belowMinimum }), ...credit.payload, ...(dueDate ? { debtDueDate: dueDate } : {}), ...(order.fulfillmentStatus !== 'DRAFT' ? { reason } : isAdmin && reason.trim() ? { reason: reason.trim() } : {}) } });
      if (dialog === 'remove-item' && selectedItem) await removeItemMutation.mutateAsync({ itemId: selectedItem.id, data: order.fulfillmentStatus === 'DRAFT' ? credit.payload : { ...(dueDate ? { debtDueDate: dueDate } : {}), reason, ...credit.payload } });
      toast.success('Sales order updated'); close();
    } catch (error) {
      if (credit.capture(error)) return;
      const code = (error as { response?: { data?: { error?: { code?: string } } } }).response?.data?.error?.code;
      setFailure(code === 'PAYMENT_IDEMPOTENCY_CONFLICT'
        ? 'This payment was already recorded from an earlier try. Close this and check the order. / سُجّلت هذه الدفعة في محاولة سابقة. أغلق النافذة وتحقق من الطلب.'
        : saveError(error, CHECK_ORDER, 'Unable to update sales order'));
    }
  })();
  const openItem = (mode: Dialog, item?: SalesOrderItem) => { setFailure(null); setDueDate(''); setSelectedItem(item ?? null); if (item) setLine({ productId: item.productId, manualProductName: item.manualProductName, manualProductModel: item.manualProductModel, quantity: item.quantity, unitPrice: item.unitPrice, discountAmount: item.discountAmount, notes: item.notes }); else setLine(emptySalesLine()); setDialog(mode); };
  const openPayment = () => { setFailure(null); setPaidAmount(order.paidAmount); setDueDate(''); setDialog('payment'); };
  const openDetails = () => { setFailure(null); setNotes(order.notes ?? ''); setDialog('edit-details'); };
  const advance = advanceOnce(async () => {
    if (!next) return;
    setFailure(null);
    try { await statusMutation.mutateAsync({ status: next }); toast.success('Fulfillment advanced'); }
    catch (error) { setFailure(saveError(error, CHECK_ORDER, 'Unable to advance fulfillment')); }
  });
  const openPlain = (mode: Dialog) => { setFailure(null); setDialog(mode); };
  const itemActions = (item: SalesOrderItem) => {
      const stockLocked = item.inventory?.state === 'ALREADY_DEDUCTED';
      return <><Button disabled={stockLocked} title={stockLocked ? 'Restore stock before editing' : undefined} size="sm" variant="ghost" icon={<Edit3 />} onClick={(event) => { event.stopPropagation(); openItem('edit-item', item); }}>Edit</Button><Button disabled={stockLocked} title={stockLocked ? 'Restore stock before removing' : undefined} size="sm" variant="ghost" icon={<Trash2 />} onClick={(event) => { event.stopPropagation(); openItem('remove-item', item); }}>Remove</Button></>;
  };
  const paymentActions = <div className="flex flex-wrap gap-2">{isAdmin && order.settlement === 'NONE' && !isFinal && <Button size="sm" variant="secondary" onClick={openPayment}>Adjust payment</Button>}{order.remainingAmount !== '0.00' && order.settlement === 'NONE' && <><Button size="sm" variant="secondary" onClick={() => openPlain('debt')}>Create Debt</Button><Button size="sm" variant="secondary" onClick={() => openPlain('installment')}>Create Plan</Button></>}{isAdmin && order.settlement !== 'NONE' && (order.debt?.status === 'CANCELLED' || order.installmentPlan?.status === 'CANCELLED') && <Button size="sm" variant="danger" onClick={() => openPlain('unlink')}>Unlink</Button>}</div>;

  return <div className="space-y-5">
    <DetailHeader
      backTo="/sales-orders"
      backLabel="Back to Sales Orders"
      title={order.orderNumber}
      status={<SalesOrderStatusChip status={order.fulfillmentStatus} />}
      subtitle={`Created ${formatBusinessDate(order.orderDate)} by ${order.createdBy.fullName}`}
      actions={<>
        <Link to={`/sales-orders/${order.id}/invoice`} className={buttonClasses('secondary')}><FileText className="h-4 w-4" /> Invoice / فاتورة</Link>
        {next && !isFinal && <Button icon={<Truck />} isLoading={statusMutation.isPending} onClick={advance}>Advance status</Button>}
        {isAdmin && !isFinal && <Button variant="danger" icon={<XCircle />} onClick={() => openPlain('cancel')}>Cancel sale / إلغاء</Button>}
        {isAdmin && isFinal && (order.returns ?? []).length === 0 && <Button variant="secondary" icon={<RotateCcw />} onClick={() => openPlain('restore')}>Restore</Button>}
        {['DELIVERED', 'PARTIALLY_RETURNED'].includes(order.fulfillmentStatus) && <Button variant="secondary" onClick={() => openPlain('return')}>Return</Button>}
      </>}
    />
    <RecordBranchLine branchId={order.branchId} />
    {orderQuery.isError && <RefreshFailed onRetry={() => orderQuery.refetch()} />}
    {failure && !dialog && <p role="alert" dir="auto" className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">{failure}</p>}
    <OrderStates order={order} />

    <div className="grid gap-5 lg:grid-cols-3">
      <div className="min-w-0 space-y-5 lg:col-span-2">
        <Card className="space-y-4">
          <div>
            <p className="text-xs text-slate-500">Bill to / الزبون</p>
            {order.customer ? <><Link to={`/customers/${order.customer.id}`} className="user-text font-semibold text-brand-700" dir="auto">{order.customer.name}</Link><p className="text-sm text-slate-500">{order.customer.phone}</p></> : <p className="text-sm font-medium text-slate-600">Cash customer</p>}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <h2 className="text-base font-semibold text-slate-900">Items / الأصناف</h2>
            {canEditItems && <Button size="sm" variant="secondary" icon={<Plus />} onClick={() => openItem('add-item')}>Add item</Button>}
          </div>
          <OrderItems items={order.items} currency={order.currency} actions={canEditItems ? itemActions : undefined} />
          <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-slate-900">Notes / ملاحظات</h2>{!isFinal && <Button size="sm" variant="ghost" icon={<Edit3 />} onClick={openDetails}>Edit</Button>}</div>
              <p className="user-text whitespace-pre-wrap text-sm text-slate-700" dir="auto">{order.notes || 'No notes.'}</p>
            </div>
            <dl className="grid grid-cols-2 content-start gap-x-8 gap-y-1 text-sm">
              <dt>Subtotal</dt><dd className="text-end tabular-nums">{formatMoney(order.itemsSubtotal, order.currency)}</dd>
              <dt>Delivery</dt><dd className="text-end tabular-nums">{formatMoney(order.deliveryFee, order.currency)}</dd>
              <dt className="border-t border-slate-200 pt-1 font-semibold">Total</dt><dd className="border-t border-slate-200 pt-1 text-end font-semibold tabular-nums">{formatMoney(order.totalAmount, order.currency)}</dd>
            </dl>
          </div>
        </Card>
        <PaymentSummaryCard order={order} actions={paymentActions} />
        <OrderReturns order={order} />
        <SalesOrderInventoryPanel order={order} isAdmin={isAdmin} />
        {isAdmin && <Card><CardHeader title="History / السجل" icon={<History />} /><SalesOrderAuditList salesOrderId={order.id} /></Card>}
      </div>
      <aside><DeliveryCard order={order} /></aside>
    </div>
    {dialog === 'return' && <SalesReturnDialog key={order.id} order={order} onClose={close} />}
    {dialog === 'cancel' && <SalesOrderCancelDialog orderId={order.id} branchId={order.branchId} onClose={close} onOpenReturn={() => setDialog('return')} />}
    <ActionDialog branchId={order.branchId} failure={failure} warningPanel={<CreditLimitWarning {...credit} isAdmin={isAdmin} />} dialog={dialog === 'return' || dialog === 'cancel' ? null : dialog} close={close} run={run} loading={[restoreMutation, debtMutation, installmentMutation, unlinkMutation, paymentMutation, updateMutation, addItemMutation, itemMutation, removeItemMutation].some((mutation) => mutation.isPending)} reason={reason} setReason={setReason} belowMinimum={belowMinimum} setBelowMinimum={setBelowMinimum} dueDate={dueDate} setDueDate={setDueDate} count={count} setCount={setCount} paidAmount={paidAmount} setPaidAmount={setPaidAmount} notes={notes} setNotes={setNotes} line={line} setLine={setLine} requiresAdmin={order.fulfillmentStatus !== 'DRAFT'} isAdmin={isAdmin} />
  </div>;
}

/**
 * Each line is one row in two tiers: the product name across the whole width, so
 * a long one stays readable, then its figures.
 */
function OrderItems({ items, currency, actions }: { items: SalesOrderItem[]; currency: SalesOrder['currency']; actions?: (item: SalesOrderItem) => React.ReactNode }) {
  return <div className="overflow-x-auto">
    <table className="w-full table-fixed text-sm text-slate-700">
      <thead className="border-b border-slate-200 text-slate-800">
        <tr>
          <th scope="col" className="w-12 py-2 text-start font-semibold">Qty</th>
          <th scope="col" className="py-2 text-end font-semibold">Unit price</th>
          <th scope="col" className="py-2 text-end font-semibold">Discount</th>
          <th scope="col" className="py-2 text-end font-semibold">Line total</th>
          {actions && <th scope="col" className="no-print w-48 py-2 text-end font-semibold max-sm:w-24">Actions</th>}
        </tr>
      </thead>
      {items.map((item) => <tbody key={item.id} className="border-b border-slate-200/70 last:border-0">
        <tr>
          <th scope="rowgroup" colSpan={actions ? 5 : 4} dir="auto" className="user-text pt-3 text-start font-medium text-slate-900">
            {item.productNameSnapshot}
            {(item.productModelSnapshot ?? item.skuSnapshot) && <span className="ms-2 text-xs font-normal text-slate-500">{item.productModelSnapshot ?? item.skuSnapshot}</span>}
          </th>
        </tr>
        <tr className="tabular-nums">
          <td className="pb-2">{item.quantity}</td>
          <td className="pb-2 text-end">{formatMoney(item.unitPrice, currency)}</td>
          <td className="pb-2 text-end">{formatMoney(item.discountAmount, currency)}</td>
          <td className="pb-2 text-end font-semibold text-slate-900">{formatMoney(item.lineTotal, currency)}</td>
          {actions && <td className="no-print pb-2"><div className="flex flex-wrap justify-end gap-1">{actions(item)}</div></td>}
        </tr>
      </tbody>)}
    </table>
  </div>;
}

/** Fulfillment, stock, debt and delivery are four different things: show each on its own. */
function OrderStates({ order }: { order: SalesOrder }) {
  const tracked = order.items.filter((item) => !['NOT_INVENTORY_LINE', 'STOCK_NOT_TRACKED', 'PREDATES_OPENING_COUNT'].includes(item.inventory?.state));
  const deducted = tracked.filter((item) => item.inventory?.state === 'ALREADY_DEDUCTED').length;
  const debtStatus = order.settlement === 'DEBT' ? order.debt?.status : order.settlement === 'INSTALLMENT' ? order.installmentPlan?.status : undefined;
  const states: { label: string; value: React.ReactNode }[] = [
    { label: 'Fulfillment / حالة الطلب', value: FULFILLMENT_STATUS_LABELS[order.fulfillmentStatus] },
    { label: 'Stock deducted / المخزون المُخرَج', value: !tracked.length ? 'No stock lines / لا أسطر مخزون'
      : <span className={deducted === tracked.length ? 'text-emerald-700' : undefined}>{deducted} of {tracked.length} lines / {deducted} من {tracked.length}</span> },
    { label: 'Debt / الدين', value: debtStatus ? `${SETTLEMENT_LABELS[order.settlement]} · ${debtStatus}` : SETTLEMENT_LABELS[order.settlement] },
    { label: 'Delivery / التوصيل', value: order.salesChannel === 'SHOP_DIRECT' ? SALES_CHANNEL_LABELS.SHOP_DIRECT
      : <>{SALES_CHANNEL_LABELS[order.salesChannel]}<span className="block font-normal text-slate-600">{order.deliveryDate ? formatBusinessDate(order.deliveryDate) : 'no date / بلا تاريخ'}</span></> },
  ];
  return <dl className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">
    {states.map((state) => <div key={state.label} className="min-w-0"><dt className="text-xs text-slate-500">{state.label}</dt><dd className="text-sm font-semibold text-slate-900">{state.value}</dd></div>)}
  </dl>;
}

function ActionDialog(props: { branchId?: string; failure: string | null; warningPanel?: import('react').ReactNode; dialog: Dialog; close: () => void; run: () => void; loading: boolean; belowMinimum: boolean; setBelowMinimum: (value: boolean) => void; reason: string; setReason: (v: string) => void; dueDate: string; setDueDate: (v: string) => void; count: number; setCount: (v: number) => void; paidAmount: string; setPaidAmount: (v: string) => void; notes: string; setNotes: (v: string) => void; line: SalesOrderLineInput; setLine: (v: SalesOrderLineInput) => void; requiresAdmin: boolean; isAdmin?: boolean }) {
  const { dialog } = props; if (!dialog) return null;
  const itemDialog = ['add-item', 'edit-item'].includes(dialog); const balanceChangingDialog = itemDialog || dialog === 'remove-item'; const adminDialog = ['cancel', 'restore', 'return', 'unlink', 'payment', 'remove-item'].includes(dialog) || (itemDialog && props.requiresAdmin);
  const title = dialog.replaceAll('-', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
  return <GuardedModal isOpen onClose={props.close} busy={props.loading} title={`${title} / إجراء إداري`}>
    <div className="space-y-4"><RecordBranchLine branchId={props.branchId} />{props.warningPanel}{itemDialog && <ProductLinePicker value={props.line} onChange={props.setLine} />}{balanceChangingDialog && props.requiresAdmin && <FormField label="Debt due date if this change leaves a balance / تاريخ استحقاق الدين عند بقاء رصيد">{(field) => <Input {...field} type="date" value={props.dueDate} onChange={(event) => props.setDueDate(event.target.value)} />}</FormField>}{dialog === 'edit-details' && <FormField label="Notes / ملاحظات">{(field) => <Textarea {...field} userText value={props.notes} onChange={(event) => props.setNotes(event.target.value)} />}</FormField>}{dialog === 'payment' && <><p className="rounded-lg bg-brand-50 p-3 text-sm text-slate-700">Additional cash goes to your custody in the invoice currency until confirmed handover. / يدخل النقد الإضافي في عهدتك بعملة الفاتورة حتى تأكيد التسليم.</p><FormField label="Paid amount / المبلغ المدفوع" hint="Total paid for this sale, including what was already paid. / إجمالي المدفوع لهذا البيع، بما فيه المدفوع سابقًا." required>{(field) => <Input {...field} numeric value={props.paidAmount} onChange={(event) => props.setPaidAmount(event.target.value)} />}</FormField><FormField label="Debt due date if a balance remains / تاريخ استحقاق الدين عند بقاء رصيد">{(field) => <Input {...field} type="date" value={props.dueDate} onChange={(event) => props.setDueDate(event.target.value)} />}</FormField></>}{['debt', 'installment'].includes(dialog) && <FormField label={dialog === 'debt' ? 'Due date / تاريخ الاستحقاق' : 'Start date / تاريخ البداية'} required>{(field) => <Input {...field} type="date" value={props.dueDate} onChange={(event) => props.setDueDate(event.target.value)} />}</FormField>}{dialog === 'installment' && <FormField label="Installment count / عدد الدفعات" required>{(field) => <Input {...field} numeric type="number" min={2} max={60} value={props.count} onChange={(event) => props.setCount(Number(event.target.value))} />}</FormField>}{itemDialog && props.isAdmin && <label className="flex gap-2 text-sm"><input type="checkbox" checked={props.belowMinimum} onChange={(event) => props.setBelowMinimum(event.target.checked)} /> Sell below the minimum price / البيع بأقل من الحد الأدنى</label>}{itemDialog && !props.requiresAdmin && props.isAdmin && <FormField label="Note (optional) / ملاحظة (اختياري)">{(field) => <Textarea {...field} userText value={props.reason} onChange={(event) => props.setReason(event.target.value)} />}</FormField>}{adminDialog && <FormField label="Note (optional) / ملاحظة (اختياري)">{(field) => <Textarea {...field} userText value={props.reason} onChange={(event) => props.setReason(event.target.value)} />}</FormField>}
      {props.failure && <p role="alert" dir="auto" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{props.failure}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><Button variant="secondary" data-discards onClick={props.close}>Cancel</Button><Button variant={['cancel', 'remove-item'].includes(dialog) ? 'danger' : 'primary'} isLoading={props.loading} onClick={props.run}>Confirm</Button></div>
    </div>
  </GuardedModal>;
}
