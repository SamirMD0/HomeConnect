import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, DetailHeader } from '../../components/ui';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { CustomerPicker } from '../customers/components/CustomerPicker';
import type { Customer } from '../customers/api/customers.api';
import { useCustomerFinancialSummary } from '../customer-financial/hooks/useCustomerFinancialSummary';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { useExchangeRates } from '../exchange-rates/hooks/useExchangeRates';
import { priceIn, todaysRate } from '../sales-orders/new-sale/new-sale-model';
import { suppliersApi } from '../suppliers/api/suppliers.api';
import type { Supplier } from '../suppliers/types/supplier.types';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect, CurrencySelect } from './ExtrasUI';
import {
  amountError, balanceAfter, DateInput, ExtrasGate, FieldError, FormActions, FormLayout, LeaveAsk,
  NeedsBranch, NoteInput, SaveError, Summary, useBackTo,
} from './extras-page';
import { Field, fieldClass, Money } from './TreasuryUI';
import { ChequeFields, emptyChequeDetails } from './ChequesPage';
import type { CashBox, Currency } from './types';
import type { ChequeDetails } from './extras-types';

const LIST = '/treasury/cheques';
const ADVANCE = 'advance';

export function ChequeNewPage() {
  const context = useTreasuryContext();
  return (
    <ExtrasGate>
      <NewCheque key={context.key[3] ?? ''} />
    </ExtrasGate>
  );
}

function NewCheque() {
  const context = useTreasuryContext();
  const [params, setParams] = useSearchParams();
  const back = useBackTo(LIST);
  const incoming = params.get('direction') !== 'OUT';
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveWarning(dirty, () => setDirty(false), true);
  const tab = (direction: 'IN' | 'OUT', label: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
      <input
        type="radio"
        name="direction"
        checked={incoming === (direction === 'IN')}
        // The other direction has its own form, so what was typed is asked about first.
        onChange={() => leave.ask(() => setParams({ direction }, { replace: true, state: back.state }))}
      />
      {label}
    </label>
  );
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Cheques / الشيكات" title="Add cheque / إضافة شيك" />
      {!context.canWrite && <NeedsBranch />}
      <fieldset className="flex flex-wrap gap-6">
        <legend className="sr-only">Direction / الاتجاه</legend>
        {tab('IN', 'Received from a customer / مقبوض من زبون')}
        {tab('OUT', 'Written to a supplier / محرّر لمورد')}
      </fieldset>
      {incoming ? <Received onDirty={setDirty} /> : <Written onDirty={setDirty} />}
      <LeaveAsk leave={leave} />
    </>
  );
}

function chequeErrors(cheque: ChequeDetails): Partial<Record<keyof ChequeDetails, string>> {
  return {
    number: cheque.number.trim() ? '' : 'Enter the cheque number / أدخل رقم الشيك',
    bankName: cheque.bankName.trim() ? '' : 'Enter the bank / أدخل المصرف',
    partyName: cheque.partyName.trim() ? '' : 'Enter the drawer or payee / أدخل الساحب أو المستفيد',
    issueDate: cheque.issueDate ? '' : 'Choose the issue date / اختر تاريخ الإصدار',
    dueDate: !cheque.dueDate
      ? 'Choose the due date / اختر تاريخ الاستحقاق'
      : cheque.dueDate < cheque.issueDate
        ? 'The due date is before the issue date / الاستحقاق قبل الإصدار'
        : '',
  };
}

/** The fields both directions share, and what they need to save. */
function useChequeForm(onDirty: (dirty: boolean) => void, partyName: string) {
  const today = todayAsBusinessDate();
  const [entered, setEntered] = useState(emptyChequeDetails);
  const [partyTyped, setPartyTyped] = useState(false);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [businessDate, setBusinessDate] = useState(today);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  // One key for this form, so a retry after a lost answer cannot record it twice.
  const [requestId] = useState(() => crypto.randomUUID());
  // The chosen customer or supplier names the cheque until someone types another name.
  const cheque = partyTyped ? entered : { ...entered, partyName };
  const errors = chequeErrors(cheque);
  const money = amountError(amount, currency);
  return {
    cheque, amount, currency, businessDate, note, tried, requestId,
    errors: tried ? errors : {},
    money,
    valid: !money && Boolean(businessDate) && !Object.values(errors).some(Boolean),
    setTried,
    setCheque: (next: ChequeDetails) => {
      if (next.partyName !== cheque.partyName) setPartyTyped(true);
      setEntered(next);
      onDirty(true);
    },
    setAmount: (next: string) => { setAmount(next.trim()); onDirty(true); },
    setCurrency: (next: Currency) => { setCurrency(next); onDirty(true); },
    setBusinessDate: (next: string) => { setBusinessDate(next); onDirty(true); },
    setNote: (next: string) => { setNote(next); onDirty(true); },
  };
}

function MoneyFields({ form, problem = '' }: { form: ReturnType<typeof useChequeForm>; problem?: string }) {
  return (
    <div className="grid items-end gap-4 sm:grid-cols-2">
      <CurrencySelect value={form.currency} onChange={form.setCurrency} />
      <div className="space-y-1">
        <Field label="Amount / المبلغ">
          <input className={fieldClass} inputMode="decimal" value={form.amount} onChange={(event) => form.setAmount(event.target.value)} />
        </Field>
        <FieldError message={(form.tried || form.amount ? form.money : '') || problem} />
      </div>
      <DateInput label="Recording date / تاريخ التسجيل" value={form.businessDate} max={todayAsBusinessDate()} onChange={form.setBusinessDate} />
    </div>
  );
}

function Received({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const context = useTreasuryContext();
  const navigate = useNavigate();
  const back = useBackTo(LIST);
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [target, setTarget] = useState('');
  const [keepExtra, setKeepExtra] = useState(false);
  const form = useChequeForm(onDirty, customer?.name ?? '');
  const financial = useCustomerFinancialSummary(customer?.id, { includePayments: false });
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const open = [
    ...(financial.data?.debts ?? [])
      .filter((row) => row.calculatedStatus !== 'CANCELLED' && Number(row.remainingBalance) > 0)
      .map((row) => ({ value: `debt:${row.id}`, label: row.description, remaining: row.remainingBalance, currency: row.currency ?? 'USD' })),
    ...(financial.data?.installmentPlans ?? [])
      .filter((row) => row.calculatedStatus !== 'CANCELLED' && Number(row.remainingBalance) > 0)
      .map((row) => ({ value: `plan:${row.id}`, label: row.description, remaining: row.remainingBalance, currency: row.currency ?? 'USD' })),
  ];
  const chosen = open.find((row) => row.value === target);
  const wallet = boxes.data?.find((box) => box.kind === 'CHEQUE_WALLET' && box.currency === form.currency && box.isActive);
  const walletAfter = balanceAfter(wallet?.balance, form.amount, form.currency, 'in');

  // The other currency counts at the official rate of the recording date, as the server does it.
  const rates = useExchangeRates();
  const cross = Boolean(chosen && chosen.currency !== form.currency);
  const rate = cross ? todaysRate(rates.data, new Date(`${form.businessDate}T00:00:00Z`)) : 0;
  const counts = !chosen || form.money || (cross && !rate)
    ? null
    : cross ? priceIn(chosen.currency, form.amount, form.currency, rate) : form.amount;
  const left = chosen && counts ? balanceAfter(chosen.remaining, counts, chosen.currency, 'out') : null;
  const over = Boolean(left?.startsWith('-'));
  const extra = chosen && over
    ? balanceAfter(form.amount, cross ? priceIn(form.currency, chosen.remaining, chosen.currency, rate) : chosen.remaining, form.currency, 'out')
    : null;
  const tooMuch = over && !keepExtra
    ? 'More than what is still owed. Lower it, or tick “Keep extra as a deposit”. / أكثر من المتبقي. خفّض المبلغ أو احتفظ بالزيادة كدفعة مسبقة.'
    : '';

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    form.setTried(true);
    if (!context.canWrite || !customer || !target || !form.valid || tooMuch) return;
    const { amount, currency, businessDate, note, requestId, cheque } = form;
    const [kind, id] = target.split(':');
    try {
      const result = (await mutation.mutateAsync(
        kind === ADVANCE
          ? {
              path: `customers/${customer.id}/advances`,
              body: { amount, currency, businessDate, paymentMethod: 'CHECK', requestId, cheque, note },
            }
          : {
              path: `/${kind === 'debt' ? 'debts' : 'installment-plans'}/${id}/payments`,
              body: {
                amount, currency, paymentDate: businessDate, paymentMethod: 'CHECK', cheque, idempotencyKey: requestId,
                ...(note.trim() ? { notes: note.trim() } : {}),
                ...(keepExtra ? { keepExtraAsAdvance: true } : {}),
              },
            }
      )) as { payments?: { id: string; idempotencyKey: string | null }[] } | undefined;
      onDirty(false);
      navigate(back.to, {
        replace: true,
        state: { saved: 'Cheque recorded / سُجّل الشيك', receipt: result?.payments?.find((row) => row.idempotencyKey === requestId)?.id },
      });
    } catch {
      // Shown beside the form; what was typed stays. The customer's figures may have changed.
      void financial.refetch();
      void boxes.refetch();
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <FormLayout
        summary={
          <Summary
            rows={[
              ['Customer / الزبون', customer?.name],
              ['Pays / يسدّد', target === ADVANCE ? 'Kept as a deposit / دفعة مسبقة' : chosen?.label],
              ['Still owed now / المتبقي الآن', chosen ? <Money key="r" value={chosen.remaining} currency={chosen.currency} /> : null],
              ['Cheque / الشيك', !form.money ? <Money key="a" value={form.amount} currency={form.currency} className="text-green-700" /> : null],
              ...(cross && chosen
                ? ([
                    ['Rate / سعر الصرف', rate ? <span key="r" dir="ltr">1 USD = {rate.toLocaleString('en-US')} LBP</span> : null],
                    ['Counts as / يُحتسب', counts ? <Money key="n" value={counts} currency={chosen.currency} /> : null],
                  ] as [string, ReactNode][])
                : []),
              ['Still owed after / المتبقي بعد', chosen && left && !tooMuch ? <Money key="s" value={over ? '0' : left} currency={chosen.currency} /> : null],
              ...(keepExtra && extra && !extra.startsWith('-')
                ? [['Kept as a deposit / دفعة مسبقة', <Money key="k" value={extra} currency={form.currency} />] as [string, ReactNode]]
                : []),
              ['Goes to / يدخل إلى', wallet?.name ?? 'Cheque wallet / محفظة الشيكات'],
              ['Branch / الفرع', wallet?.branch.name],
              ['Wallet now / المحفظة الآن', wallet ? <Money key="w" value={wallet.balance} currency={wallet.currency} /> : null],
              ['Wallet after / المحفظة بعد', walletAfter ? <Money key="x" value={walletAfter} currency={form.currency} /> : null],
            ]}
          />
        }
      >
        <Card dense className="space-y-4">
          <CustomerPicker selectedCustomer={customer} onSelect={(next) => { setCustomer(next); setTarget(''); onDirty(true); }} />
          <FieldError message={form.tried && !customer ? 'Choose a customer / اختر زبوناً' : ''} />
          {customer && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">What the cheque pays / ماذا يسدّد الشيك</legend>
              {financial.isLoading && <p role="status" className="text-sm text-slate-500">Loading debts… / تحميل الديون…</p>}
              {financial.isError && (
                <p role="alert" className="text-sm text-red-700">
                  Debts could not be loaded. / تعذّر تحميل الديون.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => void financial.refetch()}>Retry</button>
                </p>
              )}
              {[...open, { value: ADVANCE, label: 'Keep as a deposit / احتفظ به كدفعة مسبقة', remaining: '', currency: 'USD' as const }].map((row) => (
                <label key={row.value} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm">
                  <input type="radio" name="target" className="mt-1" checked={target === row.value} onChange={() => { setTarget(row.value); onDirty(true); }} />
                  <span className="min-w-0">
                    <span className="user-text block font-medium" dir="auto">{row.label}</span>
                    {row.remaining && <Money value={row.remaining} currency={row.currency} />}
                  </span>
                </label>
              ))}
              <FieldError message={form.tried && !target ? 'Choose what the cheque pays / اختر ماذا يسدّد' : ''} />
            </fieldset>
          )}
        </Card>
        <Card dense className="space-y-4">
          <MoneyFields form={form} problem={tooMuch} />
          {cross && !rate && !rates.isLoading && (
            <p role="alert" className="text-sm text-amber-700">
              {rates.isError ? (
                <>
                  The exchange rate could not be loaded. / تعذّر تحميل سعر الصرف.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => void rates.refetch()}>Retry</button>
                </>
              ) : (
                'No exchange rate is set for this date. / لا سعر صرف لهذا التاريخ.'
              )}
            </p>
          )}
          <ChequeFields value={form.cheque} onChange={form.setCheque} errors={form.errors} />
          {target && target !== ADVANCE && (
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={keepExtra} onChange={(event) => { setKeepExtra(event.target.checked); onDirty(true); }} />
              Keep extra as a deposit / احتفظ بالزيادة كدفعة مسبقة
            </label>
          )}
          <NoteInput value={form.note} onChange={form.setNote} />
        </Card>
        <SaveError error={mutation.error} check={{ to: back.to, label: 'Check the cheque list / تحقق من سجل الشيكات' }} />
        <FormActions to={back.to} saving={mutation.isPending} disabled={!context.canWrite} label="Save cheque / حفظ الشيك" />
      </FormLayout>
    </form>
  );
}

function Written({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const context = useTreasuryContext();
  const navigate = useNavigate();
  const back = useBackTo(LIST);
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  const [search, setSearch] = useState('');
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [bankBoxId, setBankBoxId] = useState('');
  const form = useChequeForm(onDirty, supplier?.name ?? '');
  const suppliers = useQuery({
    queryKey: ['suppliers', 'cheque-search', context.key[3], search],
    queryFn: () => suppliersApi.list({ search, pageSize: 10, isActive: true }),
    enabled: context.enabled,
  });
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const bank = boxes.data?.find((box) => box.id === bankBoxId);
  const owed = supplier?.balanceByCurrency?.[form.currency];

  const owedAfter = balanceAfter(owed, form.amount, form.currency, 'out');

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    form.setTried(true);
    if (!context.canWrite || !supplier || !form.valid) return;
    const { amount, currency, businessDate, note, requestId, cheque } = form;
    const typed = note.trim();
    try {
      await mutation.mutateAsync({
        path: `/suppliers/${supplier.id}/transactions`,
        body: {
          type: 'SUPPLIER_PAYMENT', paymentMethod: 'CHEQUE', amount, currency, transactionDate: businessDate,
          // The ledger line needs words; a note is not required, so the cheque names itself.
          description: typed.length >= 3 ? typed.slice(0, 500) : `Cheque ${cheque.number.trim()}`,
          ...(typed ? { notes: typed } : {}),
          ...(bankBoxId ? { treasuryBoxId: bankBoxId } : {}),
          idempotencyKey: requestId,
          cheque,
        },
      });
      onDirty(false);
      navigate(back.to, { replace: true, state: { saved: 'Cheque recorded / سُجّل الشيك' } });
    } catch {
      void suppliers.refetch();
      void boxes.refetch();
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <FormLayout
        summary={
          <Summary
            rows={[
              ['Supplier / المورد', supplier?.name],
              ['Owed now / المستحق الآن', supplier && owed !== undefined ? <Money key="o" value={owed} currency={form.currency} /> : null],
              ['Cheque / الشيك', !form.money ? <Money key="a" value={form.amount} currency={form.currency} /> : null],
              ['Owed after / المستحق بعد', supplier && owedAfter !== null ? <Money key="s" value={owedAfter} currency={form.currency} /> : null],
              ['Bank box / الصندوق المصرفي', bank?.name],
              ['Branch / الفرع', bank?.branch.name],
              ['Bank balance / رصيد المصرف', bank ? <Money key="b" value={bank.balance} currency={bank.currency} /> : null],
            ]}
          />
        }
      >
        <Card dense className="space-y-3">
          <Field label="Search supplier / ابحث عن مورد">
            <input type="search" className={fieldClass} dir="auto" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {suppliers.data?.items.map((row) => (
              <li key={row.id}>
                <button type="button" aria-pressed={supplier?.id === row.id} onClick={() => { setSupplier(row); onDirty(true); }}
                  className="w-full px-3 py-2 text-start text-sm aria-pressed:bg-brand-50">
                  <span className="user-text block font-medium" dir="auto">{row.name}</span>
                  <span className="text-xs text-slate-500">{row.phone}</span>
                </button>
              </li>
            ))}
            {suppliers.isError && !suppliers.data ? (
              <li role="alert" className="p-3 text-sm text-red-700">
                Suppliers could not be loaded. / تعذّر تحميل الموردين.{' '}
                <button type="button" className="font-semibold underline" onClick={() => void suppliers.refetch()}>Retry</button>
              </li>
            ) : (
              suppliers.data?.items.length === 0 && <li className="p-3 text-sm text-slate-500">No matching suppliers / لا موردين</li>
            )}
          </ul>
          {supplier && <p className="user-text text-sm font-semibold" dir="auto">{supplier.name}</p>}
          <FieldError message={form.tried && !supplier ? 'Choose a supplier / اختر مورداً' : ''} />
        </Card>
        <Card dense className="space-y-4">
          <MoneyFields form={form} />
          <BoxSelect
            boxes={(boxes.data ?? []).filter((box) => box.kind === 'BANK')}
            currency={form.currency}
            value={bankBoxId}
            onChange={(id) => { setBankBoxId(id); onDirty(true); }}
            label="Bank box (optional) / الصندوق المصرفي (اختياري)"
            required={false}
          />
          <ChequeFields value={form.cheque} onChange={form.setCheque} errors={form.errors} />
          <NoteInput value={form.note} onChange={form.setNote} />
        </Card>
        <SaveError error={mutation.error} check={{ to: `${LIST}?direction=OUT`, label: 'Check the cheque list / تحقق من سجل الشيكات' }} />
        <FormActions to={back.to} saving={mutation.isPending} disabled={!context.canWrite} label="Save cheque / حفظ الشيك" />
      </FormLayout>
    </form>
  );
}
