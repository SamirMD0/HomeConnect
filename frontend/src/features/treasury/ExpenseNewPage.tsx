import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Card, DetailHeader } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect, CurrencySelect } from './ExtrasUI';
import {
  amountError, balanceAfter, DateInput, ExtrasGate, FieldError, FormActions, FormLayout, LeaveAsk,
  NeedsBranch, NoteInput, ReadProblem, SaveError, Summary, useBackTo,
} from './extras-page';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { categoryName } from './ExpensesPage';
import type { CashBox, Currency } from './types';
import type { ExpenseCategory, ExpenseRecord } from './extras-types';

const LIST = '/treasury/expenses';

/** Owner withdrawals and capital are admin-only; accountants record shop expenses only. */
export function recordableCategories(categories: ExpenseCategory[], admin: boolean) {
  return categories.filter((row) => row.isActive && (admin || row.kind === 'EXPENSE'));
}

export function ExpenseNewPage() {
  const context = useTreasuryContext();
  return (
    <ExtrasGate accountant>
      {/* Another branch has other boxes, so its form starts empty. */}
      <ExpenseForm key={context.key[3] ?? ''} />
    </ExtrasGate>
  );
}

function ExpenseForm() {
  const context = useTreasuryContext();
  const navigate = useNavigate();
  const location = useLocation();
  const back = useBackTo(LIST);
  const today = todayAsBusinessDate();
  const categories = useTreasuryQuery<ExpenseCategory[]>('expense-categories');
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  // One key for this form, so a retry after a lost answer cannot record it twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const [categoryId, setCategoryId] = useState('');
  const [businessDate, setBusinessDate] = useState(today);
  const [currency, setCurrency] = useState<Currency>('USD');
  const [amount, setAmount] = useState('');
  const [boxId, setBoxId] = useState('');
  const [payee, setPayee] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const leave = useLeaveWarning(
    !saved && Boolean(categoryId || amount || boxId || payee || reference || note || businessDate !== today),
    undefined,
    true
  );

  const category = categories.data?.find((row) => row.id === categoryId);
  const box = boxes.data?.find((row) => row.id === boxId);
  const incoming = category?.kind === 'CAPITAL_IN';
  // Money set aside for a handover cannot be spent.
  const now = incoming ? box?.balance : box?.spendableBalance;
  const after = balanceAfter(now, amount, currency, incoming ? 'in' : 'out');
  const errors = {
    category: categoryId ? '' : 'Choose a category / اختر فئة',
    amount: amountError(amount, currency),
    box: boxId ? '' : 'Choose a funds box / اختر صندوقاً',
    date: businessDate ? '' : 'Choose a date / اختر التاريخ',
  };
  const problem = (key: keyof typeof errors) => <FieldError message={tried ? errors[key] : ''} />;

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!context.canWrite || Object.values(errors).some(Boolean)) return;
    try {
      const record = (await mutation.mutateAsync({
        path: 'expenses',
        body: {
          categoryId, boxId, currency, amount, businessDate, note,
          payee: payee || null, reference: reference || null, requestId,
        },
      })) as ExpenseRecord;
      setSaved(true);
      navigate(`${LIST}/${record.id}`, { replace: true, state: location.state });
    } catch {
      // Shown beside the form; what was typed stays. Balances may have moved meanwhile.
      void boxes.refetch();
    }
  });

  const failed = categories.error ?? boxes.error;
  const header = <DetailHeader backTo={back.to} backLabel="Expenses / المصاريف" title="Record expense / تسجيل مصروف" />;
  if (!categories.data || !boxes.data)
    return (
      <>
        {header}
        {failed ? (
          <ReadProblem error={failed} retry={() => { void categories.refetch(); void boxes.refetch(); }} back={{ to: back.to, label: 'Expenses / المصاريف' }} />
        ) : (
          <State kind="loading" />
        )}
      </>
    );
  return (
    <>
      {header}
      {!context.canWrite && <NeedsBranch />}
      {failed && <RefreshFailed onRetry={() => { void categories.refetch(); void boxes.refetch(); }} />}
      <form onSubmit={submit} noValidate>
        <FormLayout
          summary={
            <Summary
              rows={[
                ['Category / الفئة', category ? categoryName(category) : null],
                [incoming ? 'Money in / داخل' : 'Money out / خارج', !amountError(amount, currency) ? <Money key="a" value={amount} currency={currency} className={incoming ? 'text-green-700' : ''} /> : null],
                ['Box / الصندوق', box?.name],
                ['Branch / الفرع', box?.branch.name],
                [incoming ? 'Balance now / الرصيد الحالي' : 'Can be spent now / المتاح الآن', box && now ? <Money key="b" value={now} currency={box.currency} /> : null],
                [incoming ? 'Balance after / الرصيد بعد' : 'Can be spent after / المتاح بعد', after !== null ? <Money key="c" value={after} currency={currency} className={after.startsWith('-') ? 'text-amber-700' : ''} /> : null],
              ]}
            />
          }
        >
          <Card dense className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Field label="Category / الفئة">
                  <select className={fieldClass} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                    <option value="">Choose / اختر</option>
                    {recordableCategories(categories.data, context.admin).map((row) => (
                      <option key={row.id} value={row.id}>{categoryName(row)}</option>
                    ))}
                  </select>
                </Field>
                {problem('category')}
              </div>
              <div className="space-y-1">
                <DateInput label="Business date / التاريخ" value={businessDate} readOnly={!context.admin} onChange={setBusinessDate} />
                {problem('date')}
              </div>
              <CurrencySelect value={currency} onChange={(value) => { setCurrency(value); setBoxId(''); }} />
              <div className="space-y-1">
                <Field label="Amount / المبلغ">
                  <input className={fieldClass} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value.trim())} />
                </Field>
                {amount ? <FieldError message={amountError(amount, currency)} /> : problem('amount')}
              </div>
            </div>
            <BoxSelect boxes={boxes.data} currency={currency} value={boxId} onChange={setBoxId} />
            {problem('box')}
            {!boxes.data.some((row) => row.isActive && row.currency === currency && row.kind !== 'CHEQUE_WALLET') && (
              <p className="text-sm text-amber-700">No {currency} box in this branch. / لا صندوق بهذه العملة في الفرع.</p>
            )}
            {context.admin && (
              <p className="text-xs leading-5 text-slate-600">
                Owner capital is money received. Withdrawals and capital stay below profit. / رأس المال المضاف هو مبلغ مقبوض. السحوبات ورأس المال منفصلان عن الربح.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Payee (optional) / المستفيد (اختياري)">
                <input className={fieldClass} maxLength={160} dir="auto" value={payee} onChange={(event) => setPayee(event.target.value)} />
              </Field>
              <Field label="Reference (optional) / المرجع (اختياري)">
                <input className={fieldClass} maxLength={160} dir="auto" value={reference} onChange={(event) => setReference(event.target.value)} />
              </Field>
            </div>
            <NoteInput value={note} onChange={setNote} />
          </Card>
          <SaveError error={mutation.error} check={{ to: back.to, label: 'Check the expense list / تحقق من القائمة' }} />
          <FormActions to={back.to} saving={mutation.isPending} disabled={!context.canWrite} label="Save / حفظ" />
        </FormLayout>
      </form>
      <LeaveAsk leave={leave} />
    </>
  );
}
