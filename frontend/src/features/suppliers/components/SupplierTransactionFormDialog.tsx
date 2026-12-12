import { ChequeFields, emptyChequeDetails } from '../../treasury/ChequesPage';
import React, { useEffect, useRef, useState } from 'react';
import { DestinationField } from '../../treasury/DestinationField';
import { fieldClass } from '../../treasury/TreasuryUI';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { Modal } from '../../../components/ui/Modal';
import { businessLabels } from '../../../shared/labels/business-labels';
import {
  canonicalMoneyInput,
  sanitizeMoneyInput,
} from '../../customer-financial/utils/money-input';
import { normalizeFinancialError } from '../../customer-financial/utils/financial-form-errors';
import { todayAsBusinessDate } from '../../customer-financial/utils/business-date';
import { useSupplierTransactionMutations } from '../hooks/useSupplierMutations';
import {
  Supplier,
  SupplierTransaction,
  SupplierTransactionDirection,
  SupplierTransactionType,
} from '../types/supplier.types';
import { supplierDirectionLabels, supplierTransactionTypeLabels } from '../utils/supplier-labels';
import {
  useSupplierReceiving,
  useSupplierReceivings,
} from '../../inventory/receiving/hooks/useSupplierReceivings';

type SupplierIdentity = Pick<Supplier, 'id' | 'name' | 'phone'>;

interface Props {
  open: boolean;
  supplier: SupplierIdentity;
  transaction?: SupplierTransaction | null;
  prefill?: SupplierTransactionPrefill | null;
  onClose: () => void;
}

export interface SupplierTransactionPrefill {
  type?: SupplierTransactionType;
  transactionDate?: string;
  dueDate?: string;
  description?: string;
  reference?: string;
  notes?: string;
  supplierReceivingId?: string;
}

const emptyForm = () => ({
  type: 'SUPPLIER_DEBT' as SupplierTransactionType,
  direction: '' as SupplierTransactionDirection | '',
  amount: '',
  transactionDate: todayAsBusinessDate(),
  dueDate: '',
  description: '',
  reference: '',
  notes: '',
  reason: '',
  supplierReceivingId: '',
});

export const supplierTransactionFormFromPrefill = (
  prefill?: SupplierTransactionPrefill | null
) => ({
  ...emptyForm(),
  ...prefill,
  amount: '',
});

export const SupplierTransactionFormDialog: React.FC<Props> = ({
  open,
  supplier,
  transaction,
  prefill,
  onClose,
}) => {
  const mutations = useSupplierTransactionMutations();
  const mutation = transaction ? mutations.update : mutations.create;
  const [form, setForm] = useState(() => supplierTransactionFormFromPrefill(prefill));
  const [currency, setCurrency] = useState<'USD' | 'LBP'>(transaction?.currency ?? 'USD');
  const [paymentMethod, setPaymentMethod] = useState<
    NonNullable<SupplierTransaction['paymentMethod']>
  >(transaction?.paymentMethod ?? 'CASH_USD');
  const [cheque, setCheque] = useState(emptyChequeDetails);
  const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  const [reversalBoxId, setReversalBoxId] = useState<string>();
  const idempotency = useRef(crypto.randomUUID());
  useEffect(() => {
    setCurrency(transaction?.currency ?? 'USD');
    setPaymentMethod(
      transaction?.paymentMethod ?? (transaction?.currency === 'LBP' ? 'CASH_LBP' : 'CASH_USD')
    );
    setTreasuryBoxId(undefined);
    setReversalBoxId(undefined);
    idempotency.current = crypto.randomUUID();
  }, [transaction, open]);
  useEffect(() => setTreasuryBoxId(undefined), [currency, paymentMethod]);
  const canChooseReceiving = open && !transaction && form.type === 'SUPPLIER_DEBT';
  const receivings = useSupplierReceivings(
    { supplierId: supplier.id, page: 1, pageSize: 100 },
    canChooseReceiving
  );
  const selectedReceiving = useSupplierReceiving(open ? form.supplierReceivingId : '');

  useEffect(() => {
    if (!transaction) {
      setForm(supplierTransactionFormFromPrefill(prefill));
      return;
    }
    setForm({
      type: transaction.type,
      direction: transaction.direction,
      amount: transaction.amount,
      transactionDate: transaction.transactionDate,
      dueDate: transaction.dueDate ?? '',
      description: transaction.description,
      reference: transaction.reference ?? '',
      notes: transaction.notes ?? '',
      reason: '',
      supplierReceivingId: transaction.supplierReceivingId ?? '',
    });
  }, [transaction, prefill, open]);

  const set =
    (key: keyof ReturnType<typeof emptyForm>) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const input = {
        type: form.type,
        direction:
          form.type === 'SUPPLIER_ADJUSTMENT'
            ? ((form.direction || undefined) as SupplierTransactionDirection | undefined)
            : undefined,
        amount: canonicalMoneyInput(form.amount),
        transactionDate: form.transactionDate,
        dueDate:
          form.type === 'SUPPLIER_DEBT' ||
          (form.type === 'SUPPLIER_ADJUSTMENT' && form.direction === 'INCREASE_OWED')
            ? form.dueDate || null
            : null,
        description: form.description,
        reference: form.reference || null,
        notes: form.notes || null,
      };
      const money =
        form.type === 'SUPPLIER_PAYMENT'
          ? {
              currency,
              paymentMethod,
              ...(treasuryBoxId ? { treasuryBoxId } : {}),
              amount: currency === 'LBP' ? form.amount : input.amount,
            }
          : {};
      if (transaction)
        await mutations.update.mutateAsync({
          id: transaction.id,
          input: {
            ...input,
            ...money,
            reason: form.reason.trim() || undefined,
            ...(reversalBoxId ? { reversalBoxId } : {}),
            ...(transaction.treasuryRevision === undefined
              ? {}
              : { expectedRevision: transaction.treasuryRevision }),
          },
        });
      else
        await mutations.create.mutateAsync({
          supplierId: supplier.id,
          input: {
            ...input,
            ...money,
            ...(!transaction && paymentMethod === 'CHEQUE' && form.type === 'SUPPLIER_PAYMENT'
              ? { cheque }
              : {}),
            ...(form.type === 'SUPPLIER_PAYMENT' ? { idempotencyKey: idempotency.current } : {}),
            supplierReceivingId: form.supplierReceivingId || null,
          },
        });
      onClose();
    } catch (error) {
      toast.error(normalizeFinancialError(error).message);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={transaction ? 'Edit Transaction / تعديل حركة' : businessLabels.supplier.addTransaction}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-md bg-slate-50 p-3">
          <p className="user-text font-semibold" dir="auto">
            {supplier.name}
          </p>
          <p className="text-sm text-slate-500">{supplier.phone}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold">
            Type / النوع
            <select
              value={form.type}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  type: event.target.value as SupplierTransactionType,
                  supplierReceivingId:
                    event.target.value === 'SUPPLIER_DEBT' ? current.supplierReceivingId : '',
                }))
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-normal"
            >
              {Object.entries(supplierTransactionTypeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {form.type === 'SUPPLIER_ADJUSTMENT' && (
            <label className="text-sm font-semibold">
              Direction / الاتجاه
              <select
                required
                value={form.direction}
                onChange={set('direction')}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-normal"
              >
                <option value="">Select / اختر</option>
                {Object.entries(supplierDirectionLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Field
            label={businessLabels.supplier.amount}
            required
            inputMode="decimal"
            value={form.amount}
            onChange={(event) =>
              setForm((current) => ({ ...current, amount: sanitizeMoneyInput(event.target.value) }))
            }
          />
          <Field
            label={businessLabels.supplier.date}
            required
            type="date"
            value={form.transactionDate}
            onChange={set('transactionDate')}
          />
          {(form.type === 'SUPPLIER_DEBT' ||
            (form.type === 'SUPPLIER_ADJUSTMENT' && form.direction === 'INCREASE_OWED')) && (
            <div>
              <Field
                label="Due date / تاريخ الاستحقاق"
                type="date"
                value={form.dueDate}
                onChange={set('dueDate')}
              />
              <p className="mt-1 text-xs text-slate-500">
                Optional; blank means Unscheduled / No Due Date / بدون تاريخ استحقاق
              </p>
            </div>
          )}
        </div>
        {form.type === 'SUPPLIER_DEBT' && (
          <section className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-3">
            <label className="block text-sm font-semibold text-slate-700">
              Receiving document (optional) / مستند الإدخال (اختياري)
              {transaction ? (
                <div className="mt-1 rounded-md border border-slate-200 bg-white px-3 py-2 font-normal">
                  {transaction.supplierReceiving
                    ? receivingLabel(transaction.supplierReceiving)
                    : 'Not linked / غير مرتبط'}
                </div>
              ) : (
                <select
                  value={form.supplierReceivingId}
                  onChange={set('supplierReceivingId')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-normal"
                >
                  <option value="">No receiving document / بدون مستند إدخال</option>
                  {receivings.data?.items.map((receiving) => (
                    <option
                      key={receiving.id}
                      value={receiving.id}
                      disabled={Boolean(receiving._count?.transactions)}
                    >
                      {receiving.receivedOn} · {receiving.referenceNumber || 'No reference'} ·{' '}
                      {receiving._count?.items ?? 0} product(s)
                      {receiving._count?.transactions ? ' · Already linked' : ''}
                    </option>
                  ))}
                </select>
              )}
            </label>
            {form.supplierReceivingId ? (
              <>
                <Link
                  to={`/inventory/receiving/${form.supplierReceivingId}`}
                  className="inline-flex text-sm font-semibold text-brand-700 hover:underline"
                >
                  View receiving document / عرض مستند الإدخال
                </Link>
                <div>
                  <p className="text-sm font-semibold">Products / المنتجات</p>
                  {selectedReceiving.isLoading ? (
                    <p className="mt-1 text-sm text-slate-500">
                      Loading products… / جارٍ تحميل المنتجات…
                    </p>
                  ) : selectedReceiving.data?.items?.length ? (
                    <ul className="mt-1 divide-y divide-blue-100 rounded-md bg-white px-3">
                      {selectedReceiving.data.items.map((item) => (
                        <li key={item.id} className="flex justify-between gap-3 py-2 text-sm">
                          <span className="user-text" dir="auto">
                            {item.product.name} · {item.product.sku}
                          </span>
                          <strong className="tabular-nums">× {item.quantity}</strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">
                      Unable to load receiving products / تعذر تحميل منتجات المستند
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">
                Select a receiving document to show its products / اختر مستند إدخال لعرض منتجاته
              </p>
            )}
          </section>
        )}
        {transaction?.paymentMethod === 'CHEQUE' && (
          <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-800">
            Registered cheques are corrected through the{' '}
            <Link className="font-semibold underline" to="/treasury/cheques">
              cheque register / سجل الشيكات
            </Link>
            . Earlier bank-posted cheques can be corrected here. / تُصحّح الشيكات المسجّلة من سجل
            الشيكات، والشيكات المصرفية السابقة من هنا.
          </p>
        )}
        {form.type === 'SUPPLIER_PAYMENT' && (
          <section className="space-y-3">
            <label className="block text-sm font-semibold">
              Currency / العملة
              <select
                className={fieldClass}
                value={currency}
                onChange={(e) => {
                  const value = e.target.value as typeof currency;
                  setCurrency(value);
                  if (paymentMethod.startsWith('CASH_'))
                    setPaymentMethod(value === 'USD' ? 'CASH_USD' : 'CASH_LBP');
                }}
              >
                <option>USD</option>
                <option>LBP</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              Payment method / طريقة الدفع
              <select
                className={fieldClass}
                value={paymentMethod}
                onChange={(e) => {
                  const value = e.target.value as typeof paymentMethod;
                  setPaymentMethod(value);
                  if (value.startsWith('CASH_')) setCurrency(value === 'CASH_USD' ? 'USD' : 'LBP');
                }}
              >
                <option value={currency === 'USD' ? 'CASH_USD' : 'CASH_LBP'}>
                  Cash / نقدي ({currency})
                </option>
                <option value="BANK_TRANSFER">Bank transfer / تحويل مصرفي</option>
                <option value="CHEQUE">Cheque / شيك</option>
              </select>
            </label>
            {!transaction && paymentMethod === 'CHEQUE' && (
              <ChequeFields value={cheque} onChange={setCheque} />
            )}
            <DestinationField
              direction="supplier"
              currency={currency}
              method={paymentMethod}
              value={treasuryBoxId}
              onChange={setTreasuryBoxId}
            />
            {transaction && (
              <>
                <h3 className="text-sm font-semibold">
                  Reverse original payment / عكس الدفعة الأصلية
                </h3>
                <DestinationField
                  direction="reversal"
                  currency={transaction.currency ?? 'USD'}
                  method="CASH"
                  value={reversalBoxId}
                  onChange={setReversalBoxId}
                />
              </>
            )}
          </section>
        )}
        <Field
          label={businessLabels.supplier.description}
          required
          value={form.description}
          onChange={set('description')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={businessLabels.supplier.reference}
            value={form.reference}
            onChange={set('reference')}
          />
          <Field label={businessLabels.supplier.notes} value={form.notes} onChange={set('notes')} />
        </div>
        {transaction && (
          <div className="border-t border-slate-200 pt-4">
            <Field
              label="Reason for the change (optional)"
              value={form.reason}
              onChange={set('reason')}
            />
          </div>
        )}
        <button
          disabled={mutation.isPending}
          className="w-full rounded-md bg-brand-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
        >
          {mutation.isPending ? 'Saving... / جارٍ الحفظ' : businessLabels.common.save}
        </button>
      </form>
    </Modal>
  );
};

const Field: React.FC<React.InputHTMLAttributes<HTMLInputElement> & { label: string }> = ({
  label,
  ...props
}) => (
  <label className="block text-sm font-semibold text-slate-700">
    {label}
    <input
      {...props}
      dir="auto"
      className="user-text-input mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-normal"
    />
  </label>
);

function receivingLabel(receiving: NonNullable<SupplierTransaction['supplierReceiving']>): string {
  return `${receiving.receivedOn} · ${receiving.referenceNumber || 'No reference'} · ${receiving.items.length} product(s)`;
}
