import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Banknote, Minus, PackagePlus, Plus, Receipt, ShoppingCart, Store, Trash2, Wallet, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { canCreateProducts } from '../../../../shared/product-permissions';
import { Badge, BilingualLabel, Button, Card, DetailHeader, FormField, IconButton, Input, PageHeader, Select } from '../../components/ui';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { useAuth } from '../../hooks/useAuth';
import { useBranchScope } from '../../features/branches/scope/BranchScopeProvider';
import { CustomerModeButtons } from '../../features/sales-orders/components/CustomerModeButtons';
import { CustomerPicker } from '../../features/customers/components/CustomerPicker';
import { ProductPicker } from '../../features/products/components/ProductPicker';
import { useCreateProduct, useProduct } from '../../features/products/hooks/useProducts';
import type { Product } from '../../features/products/types/product.types';
import { productSellingPrice } from '../../features/sales-orders/utils/quick-order-payload';
import { setLeaveGuard } from '../../lib/leave-guard';
import { useBusyLock } from '../../features/updates/UpdateBusyContext';
import { todayString as today } from '../../features/sales-orders/utils/sales-order-dates';
import { CHECK_ORDER_LIST, saveError } from '../../features/sales-orders/utils/sales-errors';
import { useCheckout, useSaleBoxes, useSaleRate, useSaleStock, type ProductStock } from '../../features/sales-orders/new-sale/new-sale.api';
import { SaleDeposits } from '../../features/sales-orders/new-sale/SaleDeposits';
import {
  buildNewSalePayload, depositTotal, dropAutoPayments, dueIn, followCash, isEmptyAuto, lineTotal, money, paidTotal, priceIn, saleProblems, saleTotal, startCash, suggestSource, todaysRate, placeProblems, lineStockBranch,
  type BranchStock, type PaymentMethod, type PlaceProblem, type SaleCurrency, type SaleDraft, type SaleLine, type SaleMode, type SalePayment, type StockSource,
} from '../../features/sales-orders/new-sale/new-sale-model';

const key = () => crypto.randomUUID();
const METHODS: [PaymentMethod, string][] = [['CASH', 'Cash / نقدًا'], ['CARD', 'Card / بطاقة'], ['BANK_TRANSFER', 'Bank transfer / تحويل'], ['CHECK', 'Cheque / شيك']];
const BOX_KIND: Record<string, string> = { CUSTODY: 'My box', BRANCH_CASH: 'Branch cash', BANK: 'Bank', CHEQUE_WALLET: 'Cheque wallet' };

const emptyDraft = (mode: SaleMode): SaleDraft => ({
  mode, currency: 'USD', orderDate: today(), customerId: null, salesChannel: 'SHOP_DIRECT', deliveryDate: '', deliveryFee: '0',
  deliveryAddress: '', debtDueDate: '', notes: '', lines: [], payments: [],
});

/**
 * M10 New sale: one page for the counter (Quick sale: walk-in, paid now) and
 * for invoices (named customer, partly paid or a debt, delivery, stock from
 * another place). Built on the sales order engine; the PC checks everything.
 */
export function NewSalePage() {
  // Leaving a sale for a new one stays on this page, so the page is started again.
  const [round, setRound] = useState(0);
  return <NewSale key={round} onRestart={() => setRound((current) => current + 1)} />;
}

function NewSale({ onRestart }: { onRestart: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const scope = useBranchScope();
  const sellingBranchId = scope.selection?.kind === 'branch' ? scope.selection.branchId : null;
  const canInvoice = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const [draft, setDraft] = useState<SaleDraft | null>(null);
  const saleKey = useRef(key());
  const rate = useSaleRate();
  const lbpRate = todaysRate(rate.data ? [rate.data] : []);
  const checkout = useCheckout();
  const stock = useSaleStock(useMemo(() => (draft?.lines ?? []).flatMap((line) => line.productId && line.trackStock ? [line.productId] : []), [draft?.lines]));
  const prefill = useProduct(params.get('productId') ?? '');
  const prefilled = useRef(false);
  const createProduct = useCreateProduct();
  const [newProduct, setNewProduct] = useState<{ name: string; model: string } | null>(null);
  useBusyLock('sales-order-in-progress', Boolean(draft?.lines.length), 'Sale in progress');
  const saveOnce = useSingleSubmit();
  const addOnce = useSingleSubmit();
  const [failure, setFailure] = useState<{ message: string; alreadySaved: boolean } | null>(null);
  const leave = useLeaveWarning(Boolean(draft?.lines.length), onRestart);

  // An automatic cash payment follows every change to the lines, the currency or the delivery fee.
  const set = (patch: Partial<SaleDraft>) => setDraft((current) => current ? followCash({ ...current, ...patch }, lbpRate) : current);
  // Today's rate can arrive after a deposit in the other currency was used.
  useEffect(() => setDraft((current) => current ? followCash(current, lbpRate) : current), [lbpRate]);
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  const stockFor = (productId: string | null) => stock.data?.find((row: ProductStock) => row.productId === productId)?.branches;

  const addProduct = (product: Product | null) => {
    if (!product) return;
    if (!product.isActive) { toast.error('Archived products cannot be sold'); return; }
    const lineKey = key();
    // Built on the lines as they are now: a new product can finish saving after others were added.
    setDraft((current) => {
      if (!current) return current;
      // A product split over two places has two lines: one more goes on the first.
      const same = current.lines.find((line) => line.productId === product.id);
      if (same) {
        return followCash({ ...current, lines: current.lines.map((line) => line === same ? { ...line, quantity: Math.min(999, line.quantity + 1) } : line) }, lbpRate);
      }
      const price = priceIn(current.currency, productSellingPrice(product), product.priceCurrency ?? 'USD', lbpRate);
      return followCash({ ...current, lines: [...current.lines, { key: lineKey, productId: product.id, name: product.name, sku: product.sku, model: product.model?.trim() || null, trackStock: product.trackStock, quantity: 1, unitPrice: price, stockSource: 'HERE', stockBranchId: null }] }, lbpRate);
    });
  };

  useEffect(() => {
    if (prefilled.current || !draft || !prefill.data) return;
    prefilled.current = true;
    addProduct(prefill.data);
  });

  // Stock places, cash boxes and deposits belong to the branch they were chosen in: choose them again.
  const lastBranch = useRef(sellingBranchId);
  useEffect(() => {
    const previous = lastBranch.current;
    lastBranch.current = sellingBranchId;
    if (!previous || previous === sellingBranchId || !draft) return;
    setDraft((current) => current ? followCash({
      ...current,
      deposits: undefined,
      lines: current.lines.map((line) => ({ ...line, stockSource: 'HERE' as StockSource, stockBranchId: null, warehouseId: null, placed: false })),
      payments: current.payments.map((payment) => ({ ...payment, boxId: '' })),
    }, lbpRate) : current);
    if (draft.lines.length || draft.payments.length) toast('Selling branch changed: check where the stock comes from and each cash box. / تغيّر فرع البيع: تحقق من مصدر المخزون وصندوق كل دفعة.');
  }, [sellingBranchId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new line takes the best place for its stock once the figures arrive.
  useEffect(() => {
    if (!draft || !stock.data || !sellingBranchId) return;
    let changed = false;
    const lines = draft.lines.map((line) => {
      if (!line.productId || !line.trackStock || line.placed) return line;
      const branches = stockFor(line.productId);
      if (!branches) return line;
      changed = true;
      const suggestion = suggestSource(line.quantity, sellingBranchId, branches);
      return { ...line, ...(draft.mode === 'QUICK' && suggestion.stockSource === 'WAITING' ? { stockSource: 'HERE' as StockSource, stockBranchId: null } : suggestion), placed: true };
    });
    if (changed) set({ lines });
  }, [stock.data, draft?.lines.length, draft?.lines.filter((line) => !line.placed).length, sellingBranchId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!draft) return <ModeChooser canInvoice={canInvoice} onChoose={(mode) => setDraft(mode === 'QUICK' ? startCash(emptyDraft(mode), key()) : emptyDraft(mode))} />;

  const delivery = draft.mode === 'INVOICE' && draft.salesChannel !== 'SHOP_DIRECT' ? draft.deliveryFee : '0';
  const total = saleTotal(draft.lines, delivery);
  const paid = paidTotal(draft.payments, draft.currency, lbpRate);
  const fromDeposits = depositTotal(draft, lbpRate);
  const remaining = total - fromDeposits - paid;
  const payments = draft.payments.filter((payment) => !isEmptyAuto(draft, payment));
  // The sale belongs to the day it is saved, not the day the page was opened.
  const day = today();
  const shortPlaces = placeProblems(draft.lines, sellingBranchId, (productId) => stockFor(productId));
  // A line whose stock was not read cannot show its place, so the sale waits for it.
  const unread = draft.lines.some((line) => line.productId && line.trackStock && !stockFor(line.productId));
  const problems = [
    ...(sellingBranchId ? [] : ['Choose the selling branch at the top of the screen.']), ...saleProblems({ ...draft, orderDate: day }, lbpRate, canInvoice),
    ...(Object.keys(shortPlaces).length ? ['Choose a place that holds enough, split the line or lower the quantity. / اختر مكانًا فيه الكمية أو قسّم السطر أو خفّض الكمية.'] : []),
    ...(unread && sellingBranchId ? [stock.isError ? 'The stock could not be read. Press Retry. / تعذرت قراءة المخزون. أعد المحاولة.' : 'Reading the stock… / جارٍ قراءة المخزون…'] : []),
  ];

  /** The line keeps what its place holds; the rest becomes a second line for the seller to place. */
  const splitLine = (line: SaleLine, held: number) => set({ lines: draft.lines.flatMap((item) => item.key === line.key
    ? [{ ...item, quantity: held }, { ...item, key: key(), quantity: item.quantity - held, warehouseId: null }]
    : [item]) });

  const addPayment = (currency: SaleCurrency = draft.currency, method: PaymentMethod = 'CASH') => {
    // A second payment is the cashier's own work: the automatic one stops following the total.
    set({ payments: [...draft.payments.map((item) => item.auto ? { ...item, auto: false } : item), { key: key(), method, currency, amount: dueIn(currency, remaining, draft.currency, lbpRate), boxId: '' }] });
  };
  // Typing an amount or changing the method or currency makes the payment the cashier's own for good.
  const changePayment = (payment: SalePayment, patch: Partial<SalePayment>) => setDraft((current) => current ? followCash({
    ...current,
    payments: current.payments.map((item) => item.key === payment.key ? { ...item, ...patch, ...('amount' in patch || 'method' in patch || 'currency' in patch ? { auto: false } : {}) } : item),
  }, lbpRate) : current);
  const showPicker = draft.mode === 'INVOICE' || choosingCustomer || Boolean(draft.customerId);
  const pressCash = () => { setChoosingCustomer(false); setDraft((current) => current ? startCash(followCash({ ...current, customerId: null, deposits: undefined }, lbpRate), key(), lbpRate) : current); };
  const changeMode = (mode: SaleMode) => setDraft((current) => {
    if (!current) return current;
    if (mode === 'QUICK') return startCash({ ...current, mode, salesChannel: 'SHOP_DIRECT', debtDueDate: '' }, key(), lbpRate);
    return followCash(dropAutoPayments({ ...current, mode }), lbpRate);
  });

  // Wrapped when pressed, not while rendering: the save reads the sale key ref.
  const submit = () => saveOnce(async () => {
    if (problems.length) return;
    setFailure(null);
    try {
      const order = await checkout.mutateAsync(buildNewSalePayload({ ...draft, orderDate: today() }, saleKey.current, lbpRate));
      toast.success(`Sale ${order.orderNumber} saved / تم حفظ البيع`);
      navigate(`/sales-orders/${order.id}`);
    } catch (error) {
      const code = (error as { response?: { data?: { error?: { code?: string } } } }).response?.data?.error?.code;
      // The sale key already did its work, with other contents: a sale exists.
      setFailure(code === 'PAYMENT_IDEMPOTENCY_CONFLICT'
        ? { alreadySaved: true, message: 'This sale was already saved from an earlier try, before these changes. Open the order list and check it. / حُفظ هذا البيع في محاولة سابقة قبل هذه التغييرات. افتح قائمة الطلبات وتحقق منه.' }
        : { alreadySaved: false, message: saveError(error, CHECK_ORDER_LIST, 'The sale was not saved') });
    }
  })();

  const addAndSell = addOnce(async () => {
    if (!newProduct) return;
    try { addProduct(await createProduct.mutateAsync({ name: newProduct.name.trim(), model: newProduct.model.trim() })); setNewProduct(null); }
    catch (error) { toast.error(saveError(error, { en: 'Check the product list', ar: 'تحقق من قائمة المنتجات' }, 'The product was not added')); }
  });

  const title = draft.mode === 'QUICK' ? { en: 'Quick sale', ar: 'بيع سريع' } : { en: 'New invoice', ar: 'فاتورة جديدة' };

  return <div className="space-y-5">
    <DetailHeader
      backTo="/sales-orders"
      backLabel="Sales orders"
      title={<BilingualLabel label={title} compact />}
      subtitle={draft.mode === 'QUICK' ? 'Walk-in, paid now, leaves now.' : 'Named customer: partly paid or a debt, delivery, stock from another branch.'}
      status={<Badge tone={lbpRate ? 'info' : 'warning'}>{lbpRate ? `Today: 1 USD = ${lbpRate.toLocaleString('en-US')} LBP` : 'No rate for today'}</Badge>}
    />

    <Card className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Customer / الزبون</h2>
          {draft.mode === 'QUICK' && <CustomerModeButtons cash={!showPicker} onCash={pressCash} onChoose={() => setChoosingCustomer(true)} />}
          {showPicker && <CustomerPicker value={draft.customerId ?? ''} onChange={(id) => set({ customerId: id || null, ...(id === draft.customerId ? {} : { deposits: undefined }) })} />}
        </section>
        <section className="grid content-start gap-3 sm:grid-cols-3">
          <FormField label="Sale type">{(field) => <Select {...field} aria-label="Sale type" value={draft.mode} onChange={(event) => changeMode(event.target.value as SaleMode)}>
            <option value="QUICK">Quick sale / بيع سريع</option>
            <option value="INVOICE" disabled={!canInvoice}>Invoice / فاتورة{canInvoice ? '' : ' (accountant or admin)'}</option>
          </Select>}</FormField>
          <FormField label="Selling branch">{(field) => <Select {...field} aria-label="Selling branch" value={sellingBranchId ?? ''} onChange={(event) => event.target.value && scope.select({ kind: 'branch', branchId: event.target.value })}>
            <option value="">Selling branch…</option>
            {scope.branches.filter((branch) => branch.isActive !== false).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </Select>}</FormField>
          <FormField label="Currency">{(field) => <Select {...field} aria-label="Currency" value={draft.currency} disabled={draft.lines.length > 0 || draft.payments.some((payment) => !payment.auto)} title={draft.lines.length ? 'Start a new sale to change the currency' : undefined} onChange={(event) => set({ currency: event.target.value as SaleCurrency, deposits: undefined })}>
            <option value="USD">USD</option><option value="LBP">LBP</option>
          </Select>}</FormField>
        </section>
      </div>

      {draft.mode === 'INVOICE' && <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Sale channel">{(field) => <Select {...field} value={draft.salesChannel} onChange={(event) => set({ salesChannel: event.target.value as SaleDraft['salesChannel'] })}>
          <option value="SHOP_DIRECT">In shop</option><option value="SHOP_DELIVERY">Delivery</option><option value="PHONE_ORDER">Phone order</option>
        </Select>}</FormField>
        <FormField label="Debt due date" hint="When something is left to pay">{(field) => <Input {...field} type="date" min={day} value={draft.debtDueDate} onChange={(event) => set({ debtDueDate: event.target.value })} />}</FormField>
        {draft.salesChannel !== 'SHOP_DIRECT' && <>
          <FormField label="Delivery date">{(field) => <Input {...field} type="date" min={day} value={draft.deliveryDate} onChange={(event) => set({ deliveryDate: event.target.value })} />}</FormField>
          <FormField label={`Delivery fee (${draft.currency})`}>{(field) => <Input {...field} numeric inputMode="decimal" value={draft.deliveryFee} onChange={(event) => set({ deliveryFee: event.target.value })} />}</FormField>
          <FormField label="Delivery address" className="sm:col-span-2">{(field) => <Input {...field} userText value={draft.deliveryAddress} onChange={(event) => set({ deliveryAddress: event.target.value })} />}</FormField>
        </>}
      </div>}

      <section className="space-y-3 border-t border-slate-200 pt-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">Products / المنتجات <span className="text-sm font-normal text-slate-500">({draft.lines.length})</span></h2>
          {canCreateProducts(user?.role)
            ? <Button size="sm" variant="ghost" icon={<PackagePlus />} onClick={() => setNewProduct((open) => open ? null : { name: '', model: '' })}>New product</Button>
            : <span className="text-xs text-slate-500">Not in the list? Ask an admin to add it. / اطلب من المسؤول إضافته.</span>}
        </div>
        {newProduct && <div className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto]">
          <Input aria-label="New product name" placeholder="Name *" userText value={newProduct.name} onChange={(event) => setNewProduct({ ...newProduct, name: event.target.value })} />
          <Input aria-label="New product model" placeholder="Model *" userText value={newProduct.model} onChange={(event) => setNewProduct({ ...newProduct, model: event.target.value })} />
          <Button size="sm" isLoading={createProduct.isPending} disabled={newProduct.name.trim().length < 2 || !newProduct.model.trim()} onClick={addAndSell}>Add and sell</Button>
        </div>}
        <ProductPicker selectedProductId={null} onSelect={addProduct} />
        {!draft.lines.length
          ? <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">Search a product by name, code or barcode to start.</p>
          : <div className="divide-y divide-slate-200 border-y border-slate-200">
            <div aria-hidden="true" className={`${LINE_GRID} py-2 text-sm font-semibold text-slate-800 max-md:hidden`}>
              <span>Product</span><span className="text-center">Qty</span><span>Unit price</span><span className="text-end">Amount</span><span />
            </div>
            {draft.lines.map((line) => <LineRow key={line.key} line={line} mode={draft.mode} currency={draft.currency} sellingBranchId={sellingBranchId} branches={stockFor(line.productId)} failed={stock.isError} onRetry={() => { void stock.refetch(); }}
              problem={shortPlaces[line.key]} onSplit={(held) => splitLine(line, held)}
              onChange={(patch) => set({ lines: draft.lines.map((item) => item.key === line.key ? { ...item, ...patch } : item) })}
              onRemove={() => set({ lines: draft.lines.filter((item) => item.key !== line.key) })} />)}
          </div>}
      </section>

      <div className="grid gap-6 border-t border-slate-200 pt-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section className="space-y-3">
          {draft.customerId && <SaleDeposits customerId={draft.customerId} branchId={sellingBranchId} used={draft.deposits ?? []} onChange={(deposits) => set({ deposits })} />}
          <div className="flex items-center justify-between"><h2 className="text-base font-semibold text-slate-900">Payment / الدفع</h2>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" icon={<Plus />} disabled={remaining <= 0} onClick={() => addPayment(draft.currency)}>{draft.currency}</Button>
              <Button size="sm" variant="secondary" icon={<Plus />} disabled={remaining <= 0 || !lbpRate} onClick={() => addPayment(draft.currency === 'USD' ? 'LBP' : 'USD')}>{draft.currency === 'USD' ? 'LBP' : 'USD'}</Button>
            </div>
          </div>
          {!payments.length && <p className="text-sm text-slate-500">{fromDeposits > 0 && remaining <= 0 ? 'The deposit pays the whole sale.' : draft.mode === 'QUICK' ? 'Press Cash above, or add a payment. Split it across USD and LBP if needed.' : fromDeposits > 0 ? 'No payment yet: what the deposit leaves becomes a debt.' : 'No payment yet: the whole invoice becomes a debt.'}</p>}
          {payments.map((payment) => <PaymentRow key={payment.key} payment={payment} branchId={sellingBranchId}
            onChange={(patch) => changePayment(payment, patch)} onRemove={() => set({ payments: draft.payments.filter((item) => item.key !== payment.key) })} />)}
        </section>

        <section className="space-y-3">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-slate-600">Total</dt><dd className="text-base font-bold tabular-nums text-slate-900">{money(total, draft.currency)}</dd></div>
            {fromDeposits > 0 && <div className="flex justify-between"><dt className="text-slate-600">Deposit used</dt><dd className="tabular-nums text-slate-700">-{money(fromDeposits, draft.currency)}</dd></div>}
            <div className="flex justify-between"><dt className="text-slate-600">Paid now</dt><dd className="tabular-nums text-emerald-700">{money(paid, draft.currency)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-1"><dt className="font-medium text-slate-700">{remaining >= 0 ? (draft.mode === 'INVOICE' ? 'Left as debt' : 'Still due') : 'Too much'}</dt>
              <dd className={`font-semibold tabular-nums ${remaining > 0 ? 'text-amber-700' : remaining < 0 ? 'text-red-700' : 'text-slate-900'}`}>{money(Math.abs(remaining), draft.currency)}</dd></div>
          </dl>
          {problems.length > 0 && <ul role="status" className="space-y-1 text-sm text-amber-800">{problems.map((problem) => <li key={problem} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{problem}</li>)}</ul>}
          {failure && <div role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p dir="auto">{failure.message}</p>
            {failure.alreadySaved && <Link to="/sales-orders" className="font-semibold text-brand-700 underline">Open the order list / قائمة الطلبات</Link>}
          </div>}
          <div className="flex justify-end">
            <Button className="w-full sm:w-auto" size="lg" icon={<ShoppingCart />} isLoading={checkout.isPending} disabled={problems.length > 0} onClick={submit}>
              {draft.mode === 'QUICK' ? 'Confirm sale / تأكيد البيع' : 'Save invoice / حفظ الفاتورة'}
            </Button>
          </div>
        </section>
      </div>
    </Card>
    {leave.asking && <ConfirmPopup title="Leave this sale?" message="The products and payments you entered will be lost. Confirm leaves; Cancel stays on this sale." onConfirm={leave.confirm} onCancel={leave.cancel} />}
  </div>;
}

/**
 * Asks before the app throws the sale away. The router here cannot block a navigation
 * itself, so a link's click is held, and the page search, notifications and signing out
 * ask through the leave guard; Back is not covered.
 */
function useLeaveWarning(active: boolean, onLeft: () => void) {
  const navigate = useNavigate();
  const [held, setHeld] = useState<{ leave: () => void } | null>(null);
  useEffect(() => active ? setLeaveGuard((leave) => setHeld({ leave })) : undefined, [active]);
  useEffect(() => {
    if (!active) return;
    const hold = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = (event.target as Element).closest?.('a[href]');
      const href = link?.getAttribute('href') ?? '';
      if (link?.getAttribute('target') === '_blank' || !(href.startsWith('/') || href.startsWith('#/'))) return;
      event.preventDefault();
      event.stopPropagation();
      const to = href.replace(/^#/, '');
      setHeld({ leave: () => navigate(to) });
    };
    document.addEventListener('click', hold, true);
    return () => document.removeEventListener('click', hold, true);
  }, [active, navigate]);
  return { asking: held !== null, cancel: () => setHeld(null), confirm: () => { held?.leave(); setHeld(null); onLeft(); } };
}

const LINE_GRID = 'flex flex-wrap items-center gap-2 md:grid md:grid-cols-[minmax(0,1fr)_9.5rem_7rem_8rem_2.5rem] md:items-center md:gap-3';

function ModeChooser({ canInvoice, onChoose }: { canInvoice: boolean; onChoose: (mode: SaleMode) => void }) {
  return <div className="space-y-5">
    <PageHeader title={{ en: 'New sale', ar: 'بيع جديد' }} description="Choose how this sale works." icon={<ShoppingCart />} />
    <div className="grid gap-4 md:grid-cols-2">
      <button type="button" onClick={() => onChoose('QUICK')} className="rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm transition hover:border-brand-400 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500">
        <Zap className="h-8 w-8 text-brand-600" /><h2 className="mt-3 text-lg font-semibold text-slate-900">Quick sale / بيع سريع</h2>
        <p className="mt-1 text-sm text-slate-600">Walk-in customer, paid in full now, the goods leave now.</p>
      </button>
      <button type="button" disabled={!canInvoice} onClick={() => onChoose('INVOICE')} className="rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm transition enabled:hover:border-brand-400 enabled:hover:shadow-md disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500">
        <Receipt className="h-8 w-8 text-brand-600" /><h2 className="mt-3 text-lg font-semibold text-slate-900">Invoice / فاتورة</h2>
        <p className="mt-1 text-sm text-slate-600">Named customer: partly paid or a debt with a due date, delivery, or stock from another branch.</p>
        {!canInvoice && <p className="mt-2 text-xs font-medium text-amber-700">Accountants and admins make invoices.</p>}
      </button>
    </div>
  </div>;
}

function LineRow({ line, mode, currency, sellingBranchId, branches, failed, onRetry, problem, onSplit, onChange, onRemove }: {
  line: SaleLine; mode: SaleMode; currency: SaleCurrency; sellingBranchId: string | null; branches?: BranchStock[];
  failed: boolean; onRetry: () => void; problem?: PlaceProblem; onSplit: (held: number) => void;
  onChange: (patch: Partial<SaleLine>) => void; onRemove: () => void;
}) {
  const here = branches?.find((branch) => branch.id === sellingBranchId)?.quantity ?? 0;
  const others = (branches ?? []).filter((branch) => branch.id !== sellingBranchId);
  const sourceValue = line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER' ? `${line.stockSource}:${line.stockBranchId}` : line.stockSource;
  const source = branches?.find((branch) => branch.id === lineStockBranch(line, sellingBranchId));
  const places = source?.warehouses ?? [];
  const floor = source?.shopFloor ?? source?.quantity ?? 0;
  const gone = Boolean(line.warehouseId) && !places.some((place) => place.id === line.warehouseId);
  return <div className={`${LINE_GRID} py-3`}>
    <p className="user-text min-w-0 basis-full break-words font-medium text-slate-900 md:col-span-full" dir="auto">
      {line.name}
      {(line.model || line.sku) && <span className="ms-2 text-xs font-normal text-slate-500">{line.model || line.sku}</span>}
    </p>
    <div className="min-w-0 basis-full md:basis-auto">
      {line.productId && line.trackStock && !branches && sellingBranchId && (failed
        ? <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-700"><span>Could not read the stock. / تعذرت قراءة المخزون.</span><Button size="sm" variant="secondary" onClick={onRetry}>Retry / إعادة المحاولة</Button></div>
        : <p role="status" className="text-xs text-slate-500">Reading the stock… / جارٍ قراءة المخزون…</p>)}
      {line.productId && line.trackStock && branches && <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={here >= line.quantity ? 'success' : 'warning'} icon={<Store />}>Here: {here}</Badge>
        {others.map((branch) => <Badge key={branch.id} tone="neutral">{branch.name}: {branch.quantity}</Badge>)}
        <Select aria-label="Stock comes from" className="h-8 max-w-full text-xs" value={sourceValue} onChange={(event) => {
          const [source, branchId] = event.target.value.split(':');
          // A warehouse belongs to one branch, so a new source starts at the shop floor again.
          onChange({ stockSource: source as StockSource, stockBranchId: branchId ?? null, warehouseId: null });
        }}>
          <option value="HERE">From this branch</option>
          {others.map((branch) => <option key={`f${branch.id}`} value={`FROM_BRANCH:${branch.id}`} disabled={branch.quantity < line.quantity}>Sell from {branch.name} ({branch.quantity})</option>)}
          {mode === 'INVOICE' && others.map((branch) => <option key={`t${branch.id}`} value={`TRANSFER:${branch.id}`} disabled={branch.quantity < line.quantity}>Transfer here from {branch.name} first</option>)}
          {mode === 'INVOICE' && <option value="WAITING">Waiting for stock (order from supplier)</option>}
        </Select>
        {(places.length > 0 || gone) && <>
          <Select aria-label={`Place for ${line.name}`} className="h-8 max-w-full text-xs" value={line.warehouseId ?? ''} onChange={(event) => onChange({ warehouseId: event.target.value || null })}>
            <option value="">Shop floor / أرض المحل ({floor})</option>
            {places.map((place) => <option key={place.id} value={place.id}>{place.name} ({place.quantity})</option>)}
            {gone && <option value={line.warehouseId!}>Unavailable warehouse, choose again</option>}
          </Select>
          <p className="basis-full text-slate-600">Shop floor {floor}{places.map((place) => <span key={place.id}> · <bdi>{place.name}</bdi> {place.quantity}</span>)}</p>
        </>}
        {problem && <div role="alert" className="flex basis-full flex-wrap items-center gap-2 text-red-700">
          <span>{problem.gone ? 'This warehouse is no longer available: choose the place again. / هذا المستودع لم يعد متاحًا.' : <><bdi>{problem.name ?? 'Shop floor'}</bdi> holds {problem.held}; {problem.lines > 1 ? `the ${problem.lines} lines from it need` : 'this line needs'} {problem.needed}. / المتوفر {problem.held} والمطلوب {problem.needed}.</>}</span>
          {!problem.gone && problem.lines === 1 && problem.held > 0 && <Button size="sm" variant="secondary" onClick={() => onSplit(problem.held)}>Split into two lines / تقسيم السطر</Button>}
        </div>}
      </div>}
      {line.stockSource === 'WAITING' && <p className="mt-2 text-xs text-amber-700">Nothing to sell here: the line waits for stock. Sellable stock never goes below zero.</p>}
    </div>
    <div className="flex items-center gap-1 md:justify-center">
      <IconButton label="One less" icon={<Minus />} size="sm" variant="secondary" disabled={line.quantity <= 1} onClick={() => onChange({ quantity: line.quantity - 1 })} />
      <Input aria-label="Quantity" numeric className="w-14" value={line.quantity} onChange={(event) => onChange({ quantity: Math.min(999, Math.max(1, Number.parseInt(event.target.value || '1', 10) || 1)) })} />
      <IconButton label="One more" icon={<Plus />} size="sm" variant="secondary" disabled={line.quantity >= 999} onClick={() => onChange({ quantity: line.quantity + 1 })} />
    </div>
    <Input aria-label="Unit price" numeric inputMode="decimal" className="w-28" value={line.unitPrice} onChange={(event) => onChange({ unitPrice: event.target.value })} />
    <p className="ms-auto font-semibold tabular-nums text-slate-900 md:ms-0 md:text-end">{money(lineTotal(line), currency)}</p>
    <IconButton label="Remove line" icon={<Trash2 />} size="sm" onClick={onRemove} />
  </div>;
}

function PaymentRow({ payment, branchId, onChange, onRemove }: { payment: SalePayment; branchId: string | null; onChange: (patch: Partial<SalePayment>) => void; onRemove: () => void }) {
  const boxes = useSaleBoxes(branchId, payment.currency, payment.method);
  const options = boxes.data ?? [];
  // The box is never empty: the default (the cashier's own box) fills it.
  useEffect(() => {
    if (!options.length) return;
    if (!options.some((box) => box.id === payment.boxId)) onChange({ boxId: (options.find((box) => box.isDefault) ?? options[0]).id });
  }, [options, payment.boxId]); // eslint-disable-line react-hooks/exhaustive-deps
  const cheque = payment.cheque ?? { number: '', bankName: '', partyName: '', issueDate: today(), dueDate: today() };
  return <div className="space-y-2 rounded-xl border border-slate-200 p-3">
    <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
      <Select aria-label="Payment method" value={payment.method} onChange={(event) => onChange({ method: event.target.value as PaymentMethod, boxId: '' })}>
        {METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <Input aria-label={`Amount in ${payment.currency}`} numeric inputMode="decimal" className="w-24 sm:w-32" value={payment.amount} onChange={(event) => onChange({ amount: event.target.value })} />
      <span className="w-10 text-sm font-medium text-slate-600">{payment.currency}</span>
    </div>
    <div className="flex items-center gap-2">
      {payment.method === 'CASH' ? <Banknote className="h-4 w-4 shrink-0 text-emerald-600" /> : <Wallet className="h-4 w-4 shrink-0 text-brand-600" />}
      {boxes.isError
        ? <p role="alert" className="flex-1 text-xs text-red-700">{boxes.error instanceof Error ? boxes.error.message : 'No box available'}</p>
        : <Select aria-label="Box" className="h-9 flex-1 text-sm" value={payment.boxId} disabled={options.length <= 1} onChange={(event) => onChange({ boxId: event.target.value })}>
          {!options.length && <option value="">Loading boxes…</option>}
          {options.map((box) => <option key={box.id} value={box.id}>{box.name} · {BOX_KIND[box.kind] ?? box.kind}</option>)}
        </Select>}
      <IconButton label="Remove payment" icon={<Trash2 />} size="sm" onClick={onRemove} />
    </div>
    {payment.method === 'CHECK' && <div className="grid gap-2 sm:grid-cols-2">
      <Input aria-label="Cheque number" placeholder="Cheque number" value={cheque.number} onChange={(event) => onChange({ cheque: { ...cheque, number: event.target.value } })} />
      <Input aria-label="Bank" placeholder="Bank" userText value={cheque.bankName} onChange={(event) => onChange({ cheque: { ...cheque, bankName: event.target.value } })} />
      <Input aria-label="Drawer" placeholder="Drawer (who wrote it)" userText className="sm:col-span-2" value={cheque.partyName} onChange={(event) => onChange({ cheque: { ...cheque, partyName: event.target.value } })} />
      <FormField label="Issued">{(field) => <Input {...field} type="date" value={cheque.issueDate} onChange={(event) => onChange({ cheque: { ...cheque, issueDate: event.target.value } })} />}</FormField>
      <FormField label="Due">{(field) => <Input {...field} type="date" value={cheque.dueDate} onChange={(event) => onChange({ cheque: { ...cheque, dueDate: event.target.value } })} />}</FormField>
    </div>}
  </div>;
}
