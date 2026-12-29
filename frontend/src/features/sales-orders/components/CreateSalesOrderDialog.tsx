import { useEffect, useMemo, useRef, useState } from 'react';
import { useBusyLock } from '../../updates/UpdateBusyContext';
import { Check, ChevronLeft, ChevronRight, Phone, Save, ShoppingBag, Truck } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, Card, FormField, Input, Modal, Select, Textarea } from '../../../components/ui';
import { CustomerPicker } from '../../customers/components/CustomerPicker';
import { useCustomer } from '../../customers/hooks/useCustomers';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { useProduct } from '../../products/hooks/useProducts';
import type { Product } from '../../products/types/product.types';
import { useCreateSalesOrder } from '../hooks/useSalesOrders';
import type { CreateSalesOrderInput, DeliveryTaxTreatment, SalesChannel, SalesOrderLineInput } from '../types/sales-orders.types';
import { SALES_CHANNEL_LABELS } from '../utils/sales-order-labels';
import { emptySalesLine, SalesOrderItemsEditor } from './SalesOrderItemsEditor';
import { salesLineForProduct } from './ProductLinePicker';
import { useAuth } from '../../../hooks/useAuth';
import { fromCents, normalizeMoney, toCents } from '../utils/sales-money';

import { CreditLimitWarning, useCreditLimitWarning } from '../../customer-financial/components/CreditLimitWarning';

type PaymentMode = 'FULL' | 'PARTIAL' | 'UNPAID';
const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };

export interface SalesOrderPrefill { productId: string }

export const salesOrderLineFromPrefill = (product: Product): SalesOrderLineInput =>
  salesLineForProduct({ ...emptySalesLine(), quantity: 1 }, product);

export function CreateSalesOrderDialog({ isOpen, onClose, prefill = null }: { isOpen: boolean; onClose: () => void; prefill?: SalesOrderPrefill | null }) {
  const { user } = useAuth();
  const create = useCreateSalesOrder();
  const credit = useCreditLimitWarning();
  const resetCredit = credit.reset;
  const receiptKey = useRef(crypto.randomUUID());
  const prefillProduct = useProduct(isOpen ? prefill?.productId ?? '' : '');
  const [step, setStep] = useState(prefill ? 3 : 0);
  const [customerId, setCustomerId] = useState('');
  const customer = useCustomer(customerId);
  const [currency, setCurrency] = useState<'USD' | 'LBP'>(prefillProduct.data?.priceCurrency ?? 'USD');
  const [channel, setChannel] = useState<SalesChannel>('SHOP_DIRECT');
  const [items, setItems] = useState<SalesOrderLineInput[]>(() => prefillProduct.data
    ? [salesOrderLineFromPrefill(prefillProduct.data)]
    : [emptySalesLine()]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('FULL');
  const [partialAmount, setPartialAmount] = useState('0.00');
  const [debtDueDate, setDebtDueDate] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('0.00');
  const [deliveryTaxTreatment, setDeliveryTaxTreatment] = useState<DeliveryTaxTreatment>('STANDARD');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [belowMinimum, setBelowMinimum] = useState(false);
  useBusyLock('sales-order-in-progress', isOpen, 'Sale in progress');
  const appliedPrefillId = useRef<string | null>(null);
  const total = useMemo(() => calculatePreview(items, channel === 'SHOP_DIRECT' ? '0.00' : deliveryFee), [items, channel, deliveryFee]);
  const paidAmount = paymentMode === 'FULL' ? total : paymentMode === 'UNPAID' ? '0.00' : normalizeMoney(partialAmount);
  const remaining = subtractPreview(total, paidAmount);
  const customerOptional = user?.role === 'ADMIN' && paymentMode === 'FULL';
  useEffect(() => { if (customer.data?.address && !deliveryAddress) setDeliveryAddress(customer.data.address); }, [customer.data?.address, deliveryAddress]);
  useEffect(() => {
    if (!isOpen) { resetCredit(); appliedPrefillId.current = null; return; }
    if (!prefill?.productId || !prefillProduct.data || appliedPrefillId.current === prefill.productId) return;
    setItems([salesOrderLineFromPrefill(prefillProduct.data)]);
    setCurrency(prefillProduct.data.priceCurrency ?? 'USD');
    setStep(3);
    appliedPrefillId.current = prefill.productId;
  }, [isOpen, prefill?.productId, prefillProduct.data, resetCredit]);

  const reset = () => { credit.reset(); receiptKey.current = crypto.randomUUID(); setCurrency('USD'); setStep(0); setCustomerId(''); setChannel('SHOP_DIRECT'); setItems([emptySalesLine()]); setPaymentMode('FULL'); setPartialAmount('0.00'); setDebtDueDate(''); setDeliveryDate(''); setDeliveryFee('0.00'); setDeliveryTaxTreatment('STANDARD'); setDeliveryAddress(''); setDeliveryNotes(''); setOverrideReason(''); setBelowMinimum(false); };
  const close = () => { reset(); appliedPrefillId.current = null; onClose(); };
  const next = () => {
    if (step === 0 && paymentMode !== 'FULL' && !debtDueDate) return toast.error('Enter the debt due date');
    if (step === 1 && !customerId && !customerOptional) return toast.error('Choose a customer');
    if (step === 3 && items.some((item) => (!item.productId && !item.manualProductName) || toCents(item.unitPrice) <= 0n)) return toast.error('Complete every item and price');
    if (step === 3 && paymentMode === 'PARTIAL' && (toCents(partialAmount) <= 0n || toCents(partialAmount) >= toCents(total))) return toast.error('Partial payment must be greater than zero and less than the total');
    if (step === 3 && channel === 'SHOP_DIRECT') setStep(5); else setStep((value) => Math.min(5, value + 1));
  };
  const back = () => { if (step === 5 && channel === 'SHOP_DIRECT') setStep(3); else setStep((value) => Math.max(0, value - 1)); };
  const submit = async (fulfillmentStatus: 'DRAFT' | 'CONFIRMED' | 'DELIVERED') => {
    if (fulfillmentStatus !== 'DRAFT' && paymentMode !== 'FULL' && !debtDueDate) {
      toast.error('Enter the debt due date before confirming');
      setStep(3);
      return;
    }
    const input: CreateSalesOrderInput = {
      ...credit.payload,
      idempotencyKey: receiptKey.current, currency,
      customerId: customerId || null, salesChannel: channel, orderDate: today(), fulfillmentStatus,
      paidAmount, debtDueDate: paymentMode === 'FULL' || fulfillmentStatus === 'DRAFT' ? null : debtDueDate,
      items,
      ...(user?.role === 'ADMIN' ? { confirmBelowMinimumPrice: belowMinimum, ...(overrideReason.trim() ? { overrideReason: overrideReason.trim() } : {}) } : {}),
      ...(channel !== 'SHOP_DIRECT' ? { deliveryDate: deliveryDate || null, deliveryFee, deliveryTaxTreatment, deliveryAddressSnapshot: deliveryAddress || null, deliveryNotes: deliveryNotes || null } : {}),
    };
    try { await create.mutateAsync(input); toast.success('Sales order created'); close(); } catch (error) { if (!credit.capture(error)) toast.error('Unable to create sales order'); }
  };

  const footer = <div className="flex w-full items-center justify-between gap-3"><div><p className="text-xs text-slate-500">Total / الإجمالي</p><p className="font-bold tabular-nums text-slate-900">{formatMoney(total, currency)} <span className="ml-2 text-sm font-medium text-slate-500">Remaining {formatMoney(remaining, currency)}</span></p></div><div className="flex gap-2">{step > 0 && <Button variant="secondary" icon={<ChevronLeft />} onClick={back}>Back</Button>}{step < 5 ? <Button icon={<ChevronRight />} iconPosition="right" onClick={next}>Next</Button> : <><Button variant="secondary" icon={<Save />} isLoading={create.isPending} onClick={() => submit('DRAFT')}>Save draft</Button><Button icon={<Check />} isLoading={create.isPending} onClick={() => submit(channel === 'SHOP_DIRECT' ? 'DELIVERED' : 'CONFIRMED')}>Confirm order</Button></>}</div></div>;

  return <Modal isOpen={isOpen} onClose={close} title="Create Sales Order / إنشاء طلب بيع" description={`Step ${step + 1} of 6`} size="xl" footer={footer}>
    {prefill?.productId && prefillProduct.isLoading && <p role="status" className="mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Loading scanned product / جارٍ تحميل المنتج الممسوح…</p>}
    {prefill?.productId && prefillProduct.isError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><span>Unable to load scanned product / تعذر تحميل المنتج الممسوح</span><Button size="sm" variant="secondary" onClick={() => prefillProduct.refetch()}>Retry / إعادة المحاولة</Button></div>}
    <CreditLimitWarning {...credit} isAdmin={user?.role === 'ADMIN'} />
    <FormField label="Transaction currency / عملة المعاملة">{(field) => <Select {...field} value={currency} onChange={(event) => setCurrency(event.target.value as 'USD' | 'LBP')}><option value="USD">USD</option><option value="LBP">LBP</option></Select>}</FormField>
    {step === 0 && <div className="space-y-4">{paymentMode !== 'UNPAID' && <p className="rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm text-slate-700">Cash received at sale goes to your {currency} custody until a handover is confirmed. / يدخل النقد المقبوض عند البيع في عهدتك حتى تأكيد التسليم.</p>}<FormField label="Payment / الدفع">{(field) => <Select {...field} value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as PaymentMode)}><option value="FULL">Paid in full / مدفوع بالكامل</option><option value="PARTIAL">Partial / جزئي</option><option value="UNPAID">Unpaid / غير مدفوع</option></Select>}</FormField>{paymentMode === 'PARTIAL' && <FormField label="Paid amount / المبلغ المدفوع" required>{(field) => <Input {...field} numeric value={partialAmount} onChange={(event) => setPartialAmount(event.target.value)} />}</FormField>}{paymentMode !== 'FULL' && <FormField label="Debt due date / تاريخ استحقاق الدين" required hint="This authorises creation of a debt for the remaining balance.">{(field) => <Input {...field} type="date" min={today()} value={debtDueDate} onChange={(event) => setDebtDueDate(event.target.value)} />}</FormField>}</div>}
    {step === 1 && <div className="space-y-3">{customerOptional && <p className="text-sm text-slate-500">Customer is optional for an admin-recorded fully paid sale / الزبون اختياري للبيع المدفوع بالكامل</p>}<CustomerPicker value={customerId} onChange={setCustomerId} /></div>}
    {step === 2 && <div className="grid gap-3 sm:grid-cols-3">{([['SHOP_DIRECT', <ShoppingBag />], ['SHOP_DELIVERY', <Truck />], ['PHONE_ORDER', <Phone />]] as const).map(([value, icon]) => <Card key={value} variant="interactive" role="button" tabIndex={0} onClick={() => setChannel(value)} className={channel === value ? 'border-brand-500 ring-2 ring-brand-500/20' : ''}><div className="mb-3 text-brand-600 [&>svg]:h-6 [&>svg]:w-6">{icon}</div><p className="font-semibold">{SALES_CHANNEL_LABELS[value]}</p></Card>)}</div>}
    {step === 3 && <SalesOrderItemsEditor items={items} onChange={setItems} />}
    {step === 4 && <div className="grid gap-4 sm:grid-cols-2"><FormField label="Delivery date / تاريخ التوصيل">{(field) => <Input {...field} type="date" min={today()} value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} />}</FormField><FormField label="Delivery fee / رسم التوصيل">{(field) => <Input {...field} numeric value={deliveryFee} onChange={(event) => setDeliveryFee(event.target.value)} />}</FormField><FormField label="Delivery VAT treatment / معاملة ضريبة التوصيل" hint="Standard VAT is the default. Choose zero-rated or exempt only when that delivery service qualifies.">{(field) => <Select {...field} value={deliveryTaxTreatment} onChange={(event) => setDeliveryTaxTreatment(event.target.value as DeliveryTaxTreatment)}><option value="STANDARD">Standard VAT / الضريبة القياسية</option><option value="ZERO_RATED">Zero-rated / خاضع لنسبة صفر</option><option value="EXEMPT">Exempt / معفى</option></Select>}</FormField><FormField className="sm:col-span-2" label="Delivery address / عنوان التوصيل">{(field) => <Textarea {...field} userText value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} />}</FormField><FormField className="sm:col-span-2" label="Delivery notes / ملاحظات التوصيل">{(field) => <Textarea {...field} userText value={deliveryNotes} onChange={(event) => setDeliveryNotes(event.target.value)} />}</FormField></div>}
    {step === 5 && <div className="grid gap-4 sm:grid-cols-2"><Review label="Customer" value={customer.data?.name ?? (customerId ? 'Selected customer / الزبون المحدد' : 'Customer')} userText /><Review label="Channel" value={SALES_CHANNEL_LABELS[channel]} /><Review label="Items" value={`${items.length} line(s)`} /><Review label="Payment" value={`${paymentMode} · paid ${formatMoney(paidAmount, currency)}`} /><Review label="Total" value={formatMoney(total, currency)} /><Review label="Remaining" value={formatMoney(remaining, currency)} />{paymentMode !== 'FULL' && <Review label="Debt due" value={debtDueDate || 'Required to confirm / مطلوب للتأكيد'} />}{user?.role === 'ADMIN' && <><label className="flex gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={belowMinimum} onChange={(event) => setBelowMinimum(event.target.checked)} /> Sell below the minimum price / البيع بأقل من الحد الأدنى</label><FormField className="sm:col-span-2" label="Note (optional) / ملاحظة (اختياري)" hint="Saved in the order history.">{(field) => <Textarea {...field} userText value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />}</FormField></>}</div>}
  </Modal>;
}

function Review({ label, value, userText = false }: { label: string; value: string; userText?: boolean }) { return <Card dense><p className="text-xs text-slate-500">{label}</p><p className={userText ? 'user-text font-semibold' : 'font-semibold'} dir={userText ? 'auto' : undefined}>{value}</p></Card>; }
function calculatePreview(items: SalesOrderLineInput[], deliveryFee: string): string { return fromCents(items.reduce((sum, item) => sum + (toCents(item.unitPrice) * BigInt(item.quantity) - toCents(item.discountAmount ?? '0.00')), 0n) + toCents(deliveryFee)); }
function subtractPreview(total: string, paid: string): string { return fromCents(toCents(total) - toCents(paid)); }
