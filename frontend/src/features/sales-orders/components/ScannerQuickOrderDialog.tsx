import { CreditLimitWarning, useCreditLimitWarning } from '../../customer-financial/components/CreditLimitWarning';
import { useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Minus, Plus, ShoppingCart } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, FormField, Input, Modal, Select, Textarea } from '../../../components/ui';
import { useAuth } from '../../../hooks/useAuth';
import { businessLabels } from '../../../shared/labels/business-labels';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
import { CustomerPicker } from '../../customers/components/CustomerPicker';
import { CustomerModeButtons } from './CustomerModeButtons';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { ProductImageView } from '../../products/components/ProductImageView';
import { ProductStockBadge } from '../../products/components/ProductStockBadge';
import { useProduct } from '../../products/hooks/useProducts';
import type { Product } from '../../products/types/product.types';
import type { SalesOrder } from '../types/sales-orders.types';
import { useCreateSalesOrder } from '../hooks/useSalesOrders';
import { useCheckout, useSaleBoxes, useSaleStock } from '../new-sale/new-sale.api';
import { placeProblems } from '../new-sale/new-sale-model';
import { SHOP_FLOOR_BILINGUAL, usePlaceChoice } from '../../inventory/warehouses/places';
import { todayString } from '../utils/sales-order-dates';
import {
  branchStockProblem,
  buildQuickCheckoutPayload,
  buildQuickOrderPayload,
  initialQuickOrderState,
  quickOrderErrorMessage,
  type QuickOrderErrors,
  type QuickOrderFormState,
  type QuickOrderPaymentMode,
  quickOrderStockAdvice,
  quickOrderTotals,
  quickOrderUsesCheckout,
  validateQuickOrder,
} from '../utils/quick-order-payload';

const labels = businessLabels.scanner;

export const QUICK_ORDER_PAYMENT_LABELS: Record<QuickOrderPaymentMode, string> = {
  PAID: labels.paidInFull,
  PARTIAL: labels.partialPayment,
  DEBT: labels.debtPayment,
};

const emptyState: QuickOrderFormState = {
  quantity: 1,
  unitPrice: '0.00',
  paymentMode: 'PAID',
  partialAmount: '',
  debtDueDate: '',
  customerId: '',
  notes: '',
};

export interface ScannerQuickOrderDialogProps {
  productId: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export function ScannerQuickOrderDialog({ productId, isOpen, onClose }: ScannerQuickOrderDialogProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const product = useProduct(isOpen ? productId ?? '' : '');
  const create = useCreateSalesOrder();
  const checkout = useCheckout();
  const scope = useContext(BranchScopeContext);
  const sellingBranchId = scope?.selection?.kind === 'branch' ? scope.selection.branchId : null;
  const [choosing, setChoosing] = useState(false);
  const receiptKey = useRef(crypto.randomUUID());
  const item = product.data;
  const initializedProductId = useRef<string | null>(item?.id ?? null);
  const [state, setState] = useState<QuickOrderFormState>(() => item ? initialQuickOrderState(item) : emptyState);
  const [errors, setErrors] = useState<QuickOrderErrors>({});
  const credit = useCreditLimitWarning();
  const resetCredit = credit.reset;
  const [serverError, setServerError] = useState('');
  const [createdOrder, setCreatedOrder] = useState<Pick<SalesOrder, 'id' | 'orderNumber'> | null>(null);
  const today = todayString();
  const totals = quickOrderTotals(state);
  // Paid in full is saved by checkout and takes the stock out now; Partial and Debt keep the old route and need a name.
  const viaCheckout = quickOrderUsesCheckout(state);
  const cash = viaCheckout && !choosing;
  const currency = (item?.priceCurrency ?? 'USD') as 'USD' | 'LBP';
  const boxes = useSaleBoxes(viaCheckout ? sellingBranchId : null, currency, 'CASH');
  const boxId = (boxes.data?.find((box) => box.isDefault) ?? boxes.data?.[0])?.id ?? '';
  const stock = useSaleStock(viaCheckout && item?.trackStock ? [item.id] : []);
  const branches = stock.data?.find((row) => row.productId === item?.id)?.branches;
  const here = branches?.find((branch) => branch.id === sellingBranchId);
  const hereQuantity = here?.quantity;
  const warehouses = here?.warehouses ?? [];
  // A warehouse belongs to one product's sale in one branch; anything else starts on the shop floor again.
  const [warehouseId, setWarehouseId] = usePlaceChoice(`${item?.id}|${sellingBranchId}`);
  const choosesPlace = viaCheckout && Boolean(item?.trackStock) && (warehouses.length > 0 || Boolean(warehouseId && here));
  const stockProblem = viaCheckout && item ? branchStockProblem(item, state.quantity, hereQuantity) : null;
  const shortPlace = choosesPlace && item ? placeProblems([{ key: 'line', productId: item.id, name: item.name, sku: item.sku, trackStock: true, quantity: state.quantity, unitPrice: state.unitPrice, stockSource: 'HERE', stockBranchId: null, warehouseId: warehouseId || null }], sellingBranchId, () => branches).line : undefined;
  const onePlaceHolds = Math.max(here?.shopFloor ?? hereQuantity ?? 0, ...warehouses.map((row) => row.quantity)) >= state.quantity;
  const branchProblem = viaCheckout && !sellingBranchId ? 'Choose the selling branch at the top of the screen' : null;
  const boxProblem = viaCheckout && sellingBranchId && boxes.isError ? quickOrderErrorMessage(boxes.error) : null;
  const blocked = Boolean(stockProblem || shortPlace || branchProblem || boxProblem || (viaCheckout && sellingBranchId && !boxId));

  useEffect(() => {
    if (!isOpen || !item || initializedProductId.current === item.id) return;
    resetCredit();
    setState(initialQuickOrderState(item));
    setErrors({});
    setServerError('');
    setCreatedOrder(null);
    initializedProductId.current = item.id;
  }, [isOpen, item, resetCredit]);

  useEffect(() => {
    if (isOpen) return;
    resetCredit();
    receiptKey.current = crypto.randomUUID();
    initializedProductId.current = null;
    setState(emptyState);
    setChoosing(false);
    setErrors({});
    setServerError('');
    setCreatedOrder(null);
  }, [isOpen, resetCredit]);

  const change = <K extends keyof QuickOrderFormState>(field: K, value: QuickOrderFormState[K]) => {
    setState((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setServerError('');
  };

  const close = () => { credit.reset();
    setWarehouseId('');
    receiptKey.current = crypto.randomUUID();
    initializedProductId.current = null;
    setState(emptyState);
    setChoosing(false);
    setErrors({});
    setServerError('');
    setCreatedOrder(null);
    onClose();
  };

  const submit = async () => {
    if (!item || !item.isActive) return;
    if (blocked) return;
    const nextErrors = validateQuickOrder(state, { isAdmin: user?.role === 'ADMIN', today, customerOptional: viaCheckout });
    if (viaCheckout && choosing && !state.customerId) nextErrors.customerId = 'Choose a customer, or press Cash';
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    setServerError('');
    try {
      if (viaCheckout) {
        const order = await checkout.mutateAsync(buildQuickCheckoutPayload({ product: item, state: { ...state, customerId: cash ? '' : state.customerId }, today, boxId, idempotencyKey: receiptKey.current, warehouseId }));
        setCreatedOrder({ id: order.id, orderNumber: order.orderNumber });
        return;
      }
      const order = await create.mutateAsync({ ...buildQuickOrderPayload({ productId: item.id, state, today }), ...credit.payload, idempotencyKey: receiptKey.current, currency: item.priceCurrency ?? 'USD' });
      setCreatedOrder({ id: order.id, orderNumber: order.orderNumber });
    } catch (error) {
      credit.capture(error);
      setServerError(quickOrderErrorMessage(error));
    }
  };

  const openOrder = () => {
    if (!createdOrder) return;
    const orderId = createdOrder.id;
    close();
    navigate(`/sales-orders/${orderId}`);
  };

  const footer = createdOrder
    ? undefined
    : <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <MoneySummary label="Total / الإجمالي" value={totals.total} currency={item?.priceCurrency} />
          <MoneySummary label="Remaining / المتبقي" value={totals.remaining} currency={item?.priceCurrency} />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={close}>{businessLabels.common.cancel}</Button>
          {item?.isActive && <Button icon={<ShoppingCart />} isLoading={create.isPending || checkout.isPending} disabled={blocked} onClick={submit}>{labels.createSalesOrder}</Button>}
        </div>
      </div>;

  return <Modal isOpen={isOpen} onClose={close} title={labels.quickOrderTitle} size="lg" footer={footer}>
    {createdOrder
      ? <ScannerQuickOrderSuccess order={createdOrder} onOpenOrder={openOrder} onScanNext={close} />
      : <div className="space-y-5">
          <CreditLimitWarning {...credit} isAdmin={user?.role === 'ADMIN'} />
          {serverError && <ScannerQuickOrderServerError message={serverError} />}

          {product.isLoading && <p role="status" className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Loading product / جارٍ تحميل المنتج…</p>}
          {product.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <span>Unable to load product details / تعذر تحميل تفاصيل المنتج</span>
            <Button size="sm" variant="secondary" onClick={() => product.refetch()}>Retry / إعادة المحاولة</Button>
          </div>}

          {item && <>
            <QuickOrderProductHeader product={item} unitPrice={state.unitPrice} />

            {!item.isActive && <div role="alert" className="flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 p-3 text-sm font-semibold text-slate-800">
              <AlertTriangle className="h-4 w-4" /> Archived product — ordering is unavailable / منتج مؤرشف — لا يمكن إنشاء طلب
            </div>}

            {item.isActive && <>
              <Card className="space-y-4">
                <SectionTitle number="1" title="Line / السطر" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Quantity / الكمية" required error={errors.quantity}>
                    {(field) => <div className="flex items-center gap-2">
                      <Button aria-label="Decrease quantity / تقليل الكمية" variant="secondary" size="sm" icon={<Minus />} onClick={() => change('quantity', Math.max(1, state.quantity - 1))} />
                      <Input {...field} numeric type="number" min={1} max={999} value={state.quantity} onChange={(event) => change('quantity', Number(event.target.value))} />
                      <Button aria-label="Increase quantity / زيادة الكمية" variant="secondary" size="sm" icon={<Plus />} onClick={() => change('quantity', Math.min(999, state.quantity + 1))} />
                    </div>}
                  </FormField>
                  <FormField label="Unit price / سعر الوحدة" required error={errors.unitPrice}>
                    {(field) => <Input {...field} numeric inputMode="decimal" value={state.unitPrice} onChange={(event) => change('unitPrice', event.target.value)} />}
                  </FormField>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <MoneySummary label="Line total / إجمالي السطر" value={totals.lineTotal} currency={item?.priceCurrency} />
                  {viaCheckout
                    ? <BranchStockBadge product={item} here={hereQuantity} problem={stockProblem} />
                    : <StockAdvice product={item} quantity={state.quantity} />}
                </div>
                {viaCheckout && item.trackStock && stock.isError && !here && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
                  <span>Could not read the stock. / تعذرت قراءة المخزون.</span>
                  <Button size="sm" variant="secondary" onClick={() => void stock.refetch()}>Retry / إعادة المحاولة</Button>
                </div>}
                {choosesPlace && <FormField label="Take from / المكان">
                  {(field) => <Select {...field} value={warehouseId} onChange={(event) => { setWarehouseId(event.target.value); setServerError(''); }}>
                    <option value="">{SHOP_FLOOR_BILINGUAL} ({here?.shopFloor ?? hereQuantity})</option>
                    {warehouses.map((row) => <option key={row.id} value={row.id}>{row.name} ({row.quantity})</option>)}
                    {shortPlace?.gone && <option value={warehouseId}>Unavailable warehouse, choose again</option>}
                  </Select>}
                </FormField>}
                {shortPlace && !stockProblem && <p role="alert" className="text-sm text-red-700">
                  {shortPlace.gone
                    ? 'This warehouse is no longer available: choose the place again. / هذا المستودع لم يعد متاحًا.'
                    : <><bdi>{shortPlace.name ?? 'Shop floor'}</bdi> holds {shortPlace.held}; this sale needs {shortPlace.needed}. {onePlaceHolds
                      ? 'Choose a place that holds enough. / اختر مكانًا فيه الكمية.'
                      : 'No single place holds enough: use New Sale to take it from two places. / لا يوجد مكان واحد فيه الكمية: استخدم صفحة بيع جديد لأخذها من مكانين.'}</>}
                </p>}
              </Card>

              <Card className="space-y-4">
                <SectionTitle number="2" title="Payment / الدفع" />
                <div className="flex flex-wrap gap-2" role="group" aria-label="Payment mode / طريقة الدفع">
                  {(Object.keys(QUICK_ORDER_PAYMENT_LABELS) as QuickOrderPaymentMode[]).map((mode) => <Button
                    key={mode}
                    variant={state.paymentMode === mode ? 'primary' : 'secondary'}
                    aria-pressed={state.paymentMode === mode}
                    onClick={() => change('paymentMode', mode)}
                  >{QUICK_ORDER_PAYMENT_LABELS[mode]}</Button>)}
                </div>
                {!viaCheckout && <p className="text-xs text-slate-500">Stock is not taken out by this order. Take it out from the order page.</p>}
                {state.paymentMode === 'PARTIAL' && <FormField label="Paid amount / المبلغ المدفوع" required error={errors.partialAmount}>
                  {(field) => <Input {...field} numeric inputMode="decimal" value={state.partialAmount} onChange={(event) => change('partialAmount', event.target.value)} />}
                </FormField>}
                {totals.remaining !== '0.00' && <FormField label="Debt due date / تاريخ استحقاق الدين" required error={errors.debtDueDate}>
                  {(field) => <Input {...field} type="date" min={today} value={state.debtDueDate} onChange={(event) => change('debtDueDate', event.target.value)} />}
                </FormField>}
              </Card>

              <Card className="space-y-3">
                <SectionTitle number="3" title="Customer / الزبون" />
                {viaCheckout && <CustomerModeButtons cash={cash} onCash={() => { setChoosing(false); change('customerId', ''); }} onChoose={() => setChoosing(true)} />}
                {!viaCheckout && <CustomerModeButtons cash={false} onCash={() => undefined} onChoose={() => setChoosing(true)} cashDisabledReason="Cash needs Paid in full. A partial payment or a debt needs a named customer." />}
                {branchProblem && <p role="alert" className="text-sm font-medium text-amber-800">{branchProblem}</p>}
                {boxProblem && <p role="alert" className="text-sm font-medium text-red-700">{boxProblem}</p>}
                {!cash && <p className="text-sm text-slate-500">
                  {viaCheckout
                    ? 'Choose the customer for this sale'
                    : totals.remaining !== '0.00'
                      ? 'Required because a balance remains / مطلوب لوجود رصيد متبقٍ'
                      : 'Choose the customer for this sale'}
                </p>}
                {!cash && <CustomerPicker value={state.customerId} onChange={(id) => change('customerId', id)} />}
                {errors.customerId && <p role="alert" className="text-xs font-medium text-red-600">{errors.customerId}</p>}
              </Card>

              <Card className="space-y-3">
                <SectionTitle number="4" title="Notes / ملاحظات" />
                <FormField label="Order note (optional) / ملاحظة الطلب (اختياري)" error={errors.notes}>
                  {(field) => <Textarea {...field} userText maxLength={1000} value={state.notes} onChange={(event) => change('notes', event.target.value)} />}
                </FormField>
              </Card>
            </>}
          </>}
        </div>}
  </Modal>;
}

export const ScannerQuickOrderServerError = ({ message }: { message: string }) => (
  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{message}</div>
);

export const ScannerQuickOrderSuccess = ({
  order,
  onOpenOrder,
  onScanNext,
}: {
  order: Pick<SalesOrder, 'id' | 'orderNumber'>;
  onOpenOrder: () => void;
  onScanNext: () => void;
}) => <div className="space-y-5 py-4 text-center">
  <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" aria-hidden="true" />
  <div>
    <h3 className="text-lg font-bold text-slate-900">Sales order created / تم إنشاء طلب البيع</h3>
    <p className="mt-1 font-mono text-sm font-semibold text-slate-600">{order.orderNumber}</p>
  </div>
  <div className="flex flex-wrap justify-center gap-2">
    <Button onClick={onOpenOrder}>{labels.openOrder}</Button>
    <Button variant="secondary" onClick={onScanNext}>{labels.scanNext}</Button>
  </div>
</div>;

const QuickOrderProductHeader = ({ product, unitPrice }: { product: Product; unitPrice: string }) => (
  <div className="grid gap-4 sm:grid-cols-[7rem_1fr]">
    <ProductImageView productId={product.id} image={product.image} alt={product.name} fit="contain" className="h-28 w-full rounded-lg border border-slate-200 bg-slate-50 p-2" />
    <div className="min-w-0">
      <h3 className="user-text text-lg font-bold text-slate-900" dir="auto">{product.name}</h3>
      <p className="user-text text-sm text-slate-600" dir="auto">{product.model}{product.brand ? ` · ${product.brand}` : ''}</p>
      <p className="mt-2 break-words font-mono text-xs text-slate-500">SKU {product.sku}{product.barcode ? ` · ${product.barcode}` : ''}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ProductStockBadge status={product.stockStatus} />
        <span className="text-sm font-bold tabular-nums text-brand-700">{formatMoney(unitPrice, product.priceCurrency)}</span>
      </div>
    </div>
  </div>
);

const StockAdvice = ({ product, quantity }: { product: Product; quantity: number }) => {
  const advice = quickOrderStockAdvice(product, quantity);
  return <Badge tone={advice.tone} icon={advice.overSelling ? <AlertTriangle /> : undefined}>{advice.label}</Badge>;
};

const BranchStockBadge = ({ product, here, problem }: { product: Product; here: number | undefined; problem: string | null }) => {
  if (!product.trackStock) return <Badge tone="info">Stock not tracked</Badge>;
  if (problem) return <Badge tone="warning" icon={<AlertTriangle />}>{problem}</Badge>;
  return <Badge tone="info">{here === undefined ? 'Checking stock here…' : `${here} here`}</Badge>;
};

const SectionTitle = ({ number, title }: { number: string; title: string }) => (
  <h3 className="font-semibold text-slate-900"><span className="text-brand-700">{number} ·</span> {title}</h3>
);

const MoneySummary = ({ label, value, currency }: { label: string; value: string; currency?: 'USD' | 'LBP' }) => <div>
  <p className="text-xs text-slate-500">{label}</p>
  <p className="font-bold tabular-nums text-slate-900">{formatMoney(value, currency)}</p>
</div>;
