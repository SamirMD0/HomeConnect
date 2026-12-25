import axios from 'axios';
import { Plus, Trash2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ProductPicker } from '../../../products/components/ProductPicker';
import { useSuppliers } from '../../../suppliers/hooks/useSuppliers';
import { useCreateSupplierReceiving, useSupplierReceivingDuplicate } from '../hooks/useSupplierReceivings';
import type { CreateSupplierReceivingInput } from '../types/supplier-receiving.types';
import { createClientIdempotencyKey } from '../../../customer-financial/utils/idempotency-key';
import { Button, Input, Textarea } from '../../../../components/ui';
import { useStockBranch } from '../../components/BranchStock';
import { PlaceError, PlaceField, SHOP_FLOOR_BILINGUAL, usePlaces } from '../../warehouses/places';

interface FormLine { key: number; productId: string; quantity: string; warehouseId?: string }
export interface ReceivingFormValues { supplierId: string; referenceNumber: string; receivedOn: string; note: string; items: FormLine[] }
let nextLineKey = 1;
const newLine = (): FormLine => ({ key: nextLineKey++, productId: '', quantity: '1' });

export function localToday(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function validateReceivingForm(values: ReceivingFormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.receivedOn) errors.receivedOn = 'Receiving date is required / تاريخ الاستلام مطلوب';
  if (!values.items.length) errors.items = 'Add at least one product / أضف منتجًا واحدًا على الأقل';
  const products = new Set<string>();
  values.items.forEach((line, index) => {
    if (!line.productId) errors[`items.${index}.productId`] = 'Select a product / اختر منتجًا';
    if (line.productId && products.has(line.productId)) errors.items = 'The same product cannot be added twice / لا يمكن إضافة المنتج نفسه مرتين';
    products.add(line.productId);
    const quantity = Number(line.quantity);
    if (!/^\d+$/.test(line.quantity) || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
      errors[`items.${index}.quantity`] = 'Quantity must be a whole number from 1 to 100,000 / يجب أن تكون الكمية عددًا صحيحًا من 1 إلى 100000';
    }
  });
  return errors;
}

export function toCreateReceivingInput(
  values: ReceivingFormValues,
  idempotencyKey?: string
): CreateSupplierReceivingInput {
  return {
    ...(idempotencyKey ? { idempotencyKey } : {}),
    supplierId: values.supplierId || null,
    referenceNumber: values.referenceNumber.trim() || null,
    receivedOn: values.receivedOn,
    note: values.note.trim() || null,
    items: values.items.map((line) => ({ productId: line.productId, quantity: Number(line.quantity), ...(line.warehouseId && { warehouseId: line.warehouseId }) })),
  };
}

export const receivingDetailPath = (id: string) => `/inventory/receiving/${id}`;
export async function createReceivingAndNavigate(
  values: ReceivingFormValues,
  createReceiving: (input: CreateSupplierReceivingInput) => Promise<{ id: string }>,
  navigate: (path: string) => void
): Promise<void> {
  const receiving = await createReceiving(toCreateReceivingInput(values));
  navigate(receivingDetailPath(receiving.id));
}
export function receivingErrorMessage(error: unknown): string {
  return axios.isAxiosError(error)
    ? error.response?.data?.error?.message ?? 'Unable to receive stock / تعذر إدخال المخزون'
    : 'Unable to receive stock / تعذر إدخال المخزون';
}

export interface ReceivingPrefill { productId: string }

/**
 * Reads a scanner hand-off out of the router state. Mirrors
 * `salesOrderPrefillFromRouteState` so both entry points behave the same way.
 *
 * The scanner only sends a product id when the product is actually receivable;
 * everything else about the document — supplier, date, quantity — is still the
 * user's to enter, and the form and backend still validate all of it.
 */
export function receivingPrefillFromRouteState(state: unknown): ReceivingPrefill | null {
  if (!state || typeof state !== 'object') return null;
  const productId = (state as { prefillReceivingProductId?: unknown }).prefillReceivingProductId;
  return typeof productId === 'string' && productId.trim() ? { productId } : null;
}

export const SupplierReceivingForm: React.FC<{ prefill?: ReceivingPrefill | null }> = ({ prefill = null }) => {
  const idempotencyKeyRef = useRef(createClientIdempotencyKey('supplier-receiving'));
  const navigate = useNavigate();
  const [values, setValues] = useState<ReceivingFormValues>({
    supplierId: '', referenceNumber: '', receivedOn: localToday(), note: '',
    items: [prefill?.productId ? { ...newLine(), productId: prefill.productId } : newLine()],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [supplierSearch, setSupplierSearch] = useState('');
  const [selectedSupplierName, setSelectedSupplierName] = useState('');
  const [supplierBranchId, setSupplierBranchId] = useState<string | undefined>(undefined);
  const [supplierDropped, setSupplierDropped] = useState(false);
  const scope = useStockBranch();
  // A second click can arrive before the button has redrawn as disabled.
  const posting = useRef(false);
  const suppliers = useSuppliers({ search: supplierSearch || undefined, isActive: true, pageSize: 10, sortBy: 'name' });
  const create = useCreateSupplierReceiving();
  const duplicate = useSupplierReceivingDuplicate(values.supplierId, values.referenceNumber);
  const places = usePlaces(scope.branchId, scope.canWrite);
  const placeUnknown = places.blocked || values.items.some((line) => places.gone(line.warehouseId));
  // A place belongs to one branch, so a switch forgets every chosen one.
  useEffect(() => { setValues((current) => ({ ...current, items: current.items.map(({ warehouseId: _forgotten, ...line }) => line) })); }, [scope.branchId]);

  const chooseSupplier = (id: string, name: string, branchId?: string) => {
    setValues((current) => ({ ...current, supplierId: id }));
    setSelectedSupplierName(name);
    setSupplierBranchId(id ? branchId ?? scope.branchId : undefined);
    setSupplierDropped(false);
  };
  // A supplier belongs to one branch. After a switch to another one, ask again; everything typed stays.
  if (values.supplierId && scope.canWrite && supplierBranchId && scope.branchId !== supplierBranchId) {
    chooseSupplier('', '');
    setSupplierSearch('');
    setSupplierDropped(true);
  }
  const updateLine = (key: number, change: Partial<FormLine>) => setValues((current) => ({ ...current, items: current.items.map((line) => line.key === key ? { ...line, ...change } : line) }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const nextErrors = validateReceivingForm(values);
    setErrors(nextErrors);
    setServerError('');
    if (Object.keys(nextErrors).length || placeUnknown || posting.current) return;
    posting.current = true;
    try {
      const receiving = await create.mutateAsync(toCreateReceivingInput(values, idempotencyKeyRef.current));
      navigate(receivingDetailPath(receiving.id));
    } catch (error) {
      posting.current = false;
      setServerError(receivingErrorMessage(error));
    }
  };
  // Posting changes stock, so only the button does it: Enter in a search or field (a scanner sends one) does not.
  const holdEnter = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
  };
  const chosen = values.items.filter((line) => line.productId);
  const totalQuantity = chosen.reduce((total, line) => total + (/^\d+$/.test(line.quantity) ? Number(line.quantity) : 0), 0);

  return <form onSubmit={submit} onKeyDown={holdEnter} className="space-y-5 rounded-xl border border-slate-200 bg-white/85 p-5 shadow-sm">
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="min-w-0 space-y-2">
        <h2 className="text-base font-semibold text-slate-900">Supplier (optional) / المورد (اختياري)</h2>
        <Input
          type="search"
          aria-label="Search supplier / البحث عن مورد"
          value={supplierSearch}
          onChange={(event) => setSupplierSearch(event.target.value)}
          placeholder="Search supplier / البحث عن مورد"
        />
        {supplierDropped && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">The branch changed — choose the supplier again / تغيّر الفرع — اختر المورد من جديد</p>}
        {values.supplierId && <div data-testid="chosen-supplier" className="flex items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm"><span className="user-text font-semibold" dir="auto">{selectedSupplierName}</span><button type="button" onClick={() => chooseSupplier('', '')} className="shrink-0 text-xs font-semibold text-brand-800">Clear / مسح</button></div>}
        <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          <button type="button" onClick={() => chooseSupplier('', '')} className="block w-full px-3 py-2 text-start text-sm hover:bg-slate-50">No supplier / بدون مورّد</button>
          {suppliers.data?.items.map((supplier) => <button key={supplier.id} type="button" onClick={() => { chooseSupplier(supplier.id, supplier.name, supplier.branchId); setSupplierSearch(''); }} className="user-text block w-full px-3 py-2 text-start text-sm hover:bg-brand-50" dir="auto">{supplier.name}</button>)}
          {suppliers.isLoading && <p className="px-3 py-2 text-xs text-slate-500">Loading suppliers… / جارٍ تحميل الموردين…</p>}
          {!suppliers.isLoading && !suppliers.data?.items.length && <p className="px-3 py-2 text-xs text-slate-500">No suppliers match / لا يوجد موردون مطابقون</p>}
        </div>
      </section>
      <section className="min-w-0 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Receipt details / بيانات المستند</h2>
        <label className="block text-sm font-semibold">Reference number (optional) / رقم المرجع (اختياري)
          <Input value={values.referenceNumber} onChange={(event) => setValues({ ...values, referenceNumber: event.target.value })} maxLength={200} className="mt-1 font-normal" />
        </label>
        <label className="block text-sm font-semibold">Receiving date / تاريخ الاستلام
          <Input required type="date" value={values.receivedOn} max={localToday()} onChange={(event) => setValues({ ...values, receivedOn: event.target.value })} className="mt-1 font-normal" />
          {errors.receivedOn && <span className="mt-1 block text-xs text-red-700">{errors.receivedOn}</span>}
        </label>
        {duplicate.data?.duplicate && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">A receiving document with this supplier and reference may already exist / قد يوجد مستند إدخال بنفس المورد والمرجع. You can still submit after checking the existing document / يمكنك المتابعة بعد مراجعة المستند الموجود.</div>}
      </section>
    </div>

    <section className="space-y-3 border-t border-slate-200 pt-4">
      <div><h2 className="text-base font-semibold text-slate-900">Products / المنتجات</h2><p className="text-xs text-slate-500">Products needing an opening count remain visible but cannot be selected / المنتجات التي تحتاج جردًا افتتاحيًا تبقى ظاهرة ولا يمكن اختيارها</p></div>
      <div className="divide-y divide-slate-200 border-y border-slate-200">
        {values.items.map((line, index) => <div key={line.key} className="grid gap-3 py-3 md:grid-cols-[minmax(0,1fr)_180px_auto]">
          <div className="min-w-0 text-sm font-semibold">Product / المنتج
            <div className="mt-1 font-normal"><ProductPicker
              selectedProductId={line.productId || null}
              onSelect={(product) => updateLine(line.key, { productId: product?.id ?? '' })}
              requireOpeningCount
              hideResultsUntilSearch
              disabledProductIds={new Set(values.items.filter((item) => item.key !== line.key).map((item) => item.productId).filter(Boolean))}
            /></div>
            {errors[`items.${index}.productId`] && <span className="mt-1 block text-xs text-red-700">{errors[`items.${index}.productId`]}</span>}
          </div>
          <div className="min-w-0 self-start space-y-2">
            <label className="block text-sm font-semibold">Quantity / الكمية
              <Input aria-label={`Quantity line ${index + 1}`} type="number" inputMode="numeric" min={1} max={100000} step={1} value={line.quantity} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} className="mt-1 font-normal tabular-nums" />
              {errors[`items.${index}.quantity`] && <span className="mt-1 block text-xs text-red-700">{errors[`items.${index}.quantity`]}</span>}
            </label>
            {(places.has || places.gone(line.warehouseId)) && <PlaceField compact ariaLabel={`Place line ${index + 1}`} floorLabel={SHOP_FLOOR_BILINGUAL} places={places} value={line.warehouseId ?? ''} onChange={(warehouseId) => updateLine(line.key, { warehouseId })} />}
          </div>
          <button aria-label={`Remove product line ${index + 1}`} type="button" disabled={values.items.length === 1} onClick={() => setValues((current) => ({ ...current, items: current.items.filter((item) => item.key !== line.key) }))} className="self-start rounded-lg p-2.5 text-red-700 hover:bg-red-50 disabled:opacity-30 md:mt-5"><Trash2 className="h-5 w-5" /></button>
        </div>)}
      </div>
      <Button variant="secondary" size="sm" icon={<Plus />} onClick={() => setValues((current) => ({ ...current, items: [...current.items, newLine()] }))}>Add line / إضافة سطر</Button>
      {errors.items && <p role="alert" className="text-sm text-red-700">{errors.items}</p>}
      <PlaceError places={places} bilingual />
    </section>

    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <label className="block text-sm font-semibold">Note (optional) / ملاحظة (اختيارية)
        <Textarea value={values.note} onChange={(event) => setValues({ ...values, note: event.target.value })} maxLength={2000} rows={3} className="mt-1 font-normal" />
      </label>
      <dl className="self-start text-sm">
        <div className="flex justify-between gap-3 py-2"><dt className="text-slate-600">Products / الأصناف</dt><dd className="tabular-nums">{chosen.length}</dd></div>
        <div className="flex justify-between gap-3 border-t border-slate-200 py-2 text-base font-bold"><dt>Total quantity / إجمالي الكمية</dt><dd data-testid="total-quantity" className="tabular-nums">{totalQuantity}</dd></div>
      </dl>
    </div>

    {serverError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{serverError}</div>}
    <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-4">
      <Button variant="secondary" onClick={() => navigate('/inventory/receiving')}>Cancel / إلغاء</Button>
      <Button type="submit" disabled={placeUnknown} isLoading={create.isPending}>{create.isPending ? 'Saving… / جارٍ الحفظ…' : 'Receive Stock / إدخال إلى المخزون'}</Button>
    </div>
  </form>;
};
