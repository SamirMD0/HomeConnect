import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { formatMoney } from '../customer-financial/utils/financial-format';
import { CustomerPicker } from '../customers/components/CustomerPicker';
import { ChequeFields, emptyChequeDetails } from '../treasury/ChequesPage';
import { DestinationField } from '../treasury/DestinationField';
import { CurrencySelect, FormError } from '../treasury/ExtrasUI';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from '../treasury/hooks';
import { Field, fieldClass } from '../treasury/TreasuryUI';
import type { Currency } from '../treasury/types';
import { amountPattern, fromCents, toCents } from './deposit-money';
import { invoiceText, type DepositInvoice } from './deposits.types';

type DepositCustomer = { id: string; name: string; phone: string };
const ALREADY_SAVED = 'This deposit was already saved from an earlier try. Check the deposits list. / حُفظ هذا العربون في محاولة سابقة. تحقق من قائمة العربون.';
const errorCode = (error: unknown) => (error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;

/** The one form for every deposit. It has no window of its own. */
export function AddDepositForm({ customer: known, onSuccess }: { customer?: DepositCustomer; onSuccess: () => void }) {
  const context = useTreasuryContext();
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  // One id for this form: pressing Save again after a lost connection cannot record the money twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const [customer, setCustomer] = useState<DepositCustomer | null>(known ?? null);
  const [currency, setCurrency] = useState<Currency>('USD');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('CASH');
  const [boxId, setBoxId] = useState<string>();
  const [date, setDate] = useState(todayAsBusinessDate);
  const [cheque, setCheque] = useState(emptyChequeDetails);
  const [invoiceId, setInvoiceId] = useState('');
  const [note, setNote] = useState('');
  const invoices = useTreasuryQuery<DepositInvoice[]>('deposits/invoices', { customerId: customer?.id }, Boolean(customer));

  if (!customer) return <CustomerPicker selectedCustomer={null} onSelect={setCustomer} />;

  const invoice = invoices.data?.find((item) => item.id === invoiceId);
  const extra = invoice && invoice.currency === currency ? toCents(amount) - toCents(invoice.balance) : 0;
  const save = once(async (event: FormEvent) => {
    event.preventDefault();
    try {
      await mutation.mutateAsync({
        path: `customers/${customer.id}/advances`,
        body: {
          amount, currency, paymentMethod: method, businessDate: date, requestId,
          ...(boxId ? { boxId } : {}),
          ...(invoiceId ? { salesOrderId: invoiceId } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(method === 'CHECK' ? { cheque } : {}),
        },
      });
      onSuccess();
    } catch {
      /* shown below */
    }
  });

  return (
    <form className="space-y-4" onSubmit={save}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <div className="min-w-0">
          <p className="user-text font-semibold text-slate-900" dir="auto">{customer.name}</p>
          <p className="text-sm text-slate-600"><bdi dir="ltr">{customer.phone}</bdi></p>
        </div>
        {!known && <Button variant="secondary" size="sm" onClick={() => { setCustomer(null); setInvoiceId(''); }}>Change customer / تغيير الزبون</Button>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount / المبلغ">
          <input className={fieldClass} inputMode="decimal" required pattern={amountPattern(currency)} value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <CurrencySelect value={currency} onChange={(value) => { setCurrency(value); setBoxId(undefined); }} />
        <Field label="Payment method / طريقة الدفع">
          <select className={fieldClass} value={method} onChange={(event) => { setMethod(event.target.value); setBoxId(undefined); }}>
            <option value="CASH">Cash / نقدي</option>
            <option value="CARD">Card / بطاقة</option>
            <option value="BANK_TRANSFER">Bank transfer / تحويل مصرفي</option>
            <option value="CHECK">Cheque / شيك</option>
            <option value="OTHER">Other / أخرى</option>
          </select>
        </Field>
        <Field label="Date / التاريخ">
          <input type="date" required className={fieldClass} readOnly={!context.admin} value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
      </div>
      {method === 'CHECK'
        ? <ChequeFields value={cheque} onChange={setCheque} />
        : <DestinationField method={method} currency={currency} value={boxId} onChange={setBoxId} />}
      <Field label="Invoice (optional) / الفاتورة (اختياري)">
        <select className={fieldClass} value={invoiceId} onChange={(event) => setInvoiceId(event.target.value)}>
          <option value="">No invoice yet / لا فاتورة بعد</option>
          {invoices.data?.map((item) => <option key={item.id} value={item.id}>{invoiceText(item)} · {formatMoney(item.balance, item.currency)} left</option>)}
        </select>
      </Field>
      {invoices.isError && (
        <p className="text-sm text-amber-800">
          Invoices could not be loaded / تعذّر تحميل الفواتير.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void invoices.refetch()}>Retry / إعادة المحاولة</button>
        </p>
      )}
      {extra > 0 && <p className="text-sm text-slate-600">The extra {formatMoney(fromCents(extra, currency), currency)} stays on the customer&apos;s account. / يبقى الفائض في حساب الزبون.</p>}
      <Field label="Note (optional) / ملاحظة (اختياري)">
        <textarea className={fieldClass} maxLength={1000} dir="auto" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormError error={errorCode(mutation.error) === 'IDEMPOTENCY_CONFLICT' ? ALREADY_SAVED : mutation.error} />
      <Button type="submit" size="lg" isLoading={mutation.isPending}>Save deposit / حفظ العربون</Button>
    </form>
  );
}
