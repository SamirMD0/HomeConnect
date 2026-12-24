import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../components/ui';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { RecordBranchLine, useRecordBranch } from '../branches/scope/branch-ui';
import { formatBusinessDate, formatMoney } from '../customer-financial/utils/financial-format';
import type { AdvanceBalances, AdvanceTarget } from '../treasury/extras-types';
import { BoxSelect, FormError, QueryState } from '../treasury/ExtrasUI';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from '../treasury/hooks';
import { Field, fieldClass } from '../treasury/TreasuryUI';
import type { CashBox, Currency } from '../treasury/types';
import { amountPattern, fromCents, toCents } from './deposit-money';
import { DepositStatusBadge, type DepositAction } from './DepositTable';
import { depositInvoiceText, invoiceText, type DepositInvoice, type DepositRow } from './deposits.types';
import { OldPrepaidDialogs } from './OldPrepaidDialogs';

type WindowProps = { row: DepositRow; onClose: () => void };

/** Opens the right window for any row's action, and saves to the row's own branch. */
export function DepositDialogs({ open, onClose }: { open: { action: DepositAction; row: DepositRow } | null; onClose: () => void }) {
  useRecordBranch(open?.row.branchId);
  if (!open) return null;
  const { action, row } = open;
  const key = `${action}:${row.id}`, props = { row, onClose };
  if (action === 'use') return <UseDeposit key={key} {...props} />;
  if (action === 'remove') return <RemoveDeposit key={key} {...props} />;
  if (action === 'cancel') return <CancelDeposit key={key} {...props} />;
  if (action === 'view' && row.kind === 'DEPOSIT') return <ViewDeposit key={key} {...props} />;
  return <OldPrepaidDialogs key={key} {...props} start={action} />;
}

function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-start justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-slate-600">{label}</dt>
          <dd className="min-w-0 text-end font-medium text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const who = (row: DepositRow): Array<[string, ReactNode]> => [
  ['Customer / الزبون', <span className="user-text" dir="auto">{row.customer.name}</span>],
  ['Invoice / الفاتورة', <span className="user-text" dir="auto">{depositInvoiceText(row)}</span>],
];
const money = (value: string, currency: Currency) => <span className="tabular-nums">{formatMoney(value, currency)}</span>;

function ViewDeposit({ row, onClose }: WindowProps) {
  const balances = useTreasuryQuery<AdvanceBalances>(`customers/${row.customer.id}/advances`);
  const deposit = balances.data?.advances.find((item) => item.id === row.id);
  return (
    <GuardedModal isOpen title="Deposit / العربون" onClose={onClose}>
      <RecordBranchLine branchId={row.branchId} />
      <div className="space-y-5">
        <Facts rows={[
          ...who(row),
          ['Deposit / العربون', money(row.amount, row.currency)],
          ['Left / المتبقي', money(row.left, row.currency)],
          ['Date / التاريخ', formatBusinessDate(row.date)],
          ['Status / الحالة', <DepositStatusBadge status={row.status} />],
        ]} />
        <QueryState pending={balances.isPending} error={balances.error} retry={() => void balances.refetch()} />
        {deposit && <>
          <Movements title="Used / المستعمل" empty="Not used yet / لم يُستعمل بعد" rows={deposit.applications.map((use) => ({ ...use, voided: Boolean(use.voidedAt) }))} />
          <Movements title="Refunded / المردود" empty="Nothing refunded / لم يُرد شيء" rows={deposit.refunds.map((refund) => ({ ...refund, currency: deposit.currency, voided: false }))} />
        </>}
      </div>
    </GuardedModal>
  );
}

function Movements({ title, empty, rows }: { title: string; empty: string; rows: Array<{ id: string; amount: string; currency: Currency; businessDate: string; voided: boolean }> }) {
  return (
    <section>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {rows.length === 0 ? <p className="mt-1 text-sm text-slate-600">{empty}</p> : (
        <ul className="mt-1 divide-y divide-slate-100 text-sm">
          {rows.map((item) => (
            <li key={item.id} className="flex justify-between gap-4 py-2">
              <span>{formatBusinessDate(item.businessDate.slice(0, 10))}{item.voided && ' · Reversed / ملغى'}</span>
              <span className="font-medium">{money(item.amount, item.currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One save, one request id for as long as the window is open: pressing again after a lost connection is safe. */
function useDepositSave(onClose: () => void) {
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  const [requestId] = useState(() => crypto.randomUUID());
  const submit = (request: () => { path: string; body: unknown } | null) => once(async (event: FormEvent) => {
    event.preventDefault();
    const input = request();
    if (!input) return;
    try {
      await mutation.mutateAsync(input);
      onClose();
    } catch {
      /* shown by FormError */
    }
  });
  return { requestId, submit, error: mutation.error, saving: mutation.isPending };
}

function UseDeposit({ row, onClose }: WindowProps) {
  const invoices = useTreasuryQuery<DepositInvoice[]>('deposits/invoices', { customerId: row.customer.id });
  const targets = useTreasuryQuery<AdvanceTarget[]>(`customers/${row.customer.id}/advance-targets`);
  const save = useDepositSave(onClose);
  const [choice, setChoice] = useState('');
  const [amount, setAmount] = useState('');
  const undelivered = invoices.data ?? [];
  // A sale also comes back as its own debt or installments: list it once.
  const others = (targets.data ?? []).filter((target) =>
    target.kind === 'sale' ? !undelivered.some((invoice) => invoice.id === target.id) : !target.salesOrderId);
  const target = others.find((item) => `${item.kind}:${item.id}` === choice);
  const invoiceId = choice.startsWith('invoice:') ? choice.slice('invoice:'.length) : '';

  const choose = (value: string) => {
    setChoice(value);
    const next = others.find((item) => `${item.kind}:${item.id}` === value);
    setAmount(next?.currency === row.currency ? fromCents(Math.min(toCents(row.free), toCents(next.remainingAmount)), row.currency) : '');
  };
  const submit = save.submit(() => {
    if (invoiceId) return { path: `deposits/${row.id}/use`, body: { salesOrderId: invoiceId, requestId: save.requestId } };
    if (!target) return null;
    const field = { debt: 'debtId', installment: 'installmentId', sale: 'salesOrderId' }[target.kind];
    return { path: `customers/${row.customer.id}/advances/${row.id}/apply`, body: { amount, requestId: save.requestId, [field]: target.id } };
  });
  const pending = invoices.isPending || targets.isPending;
  const failed = invoices.error ?? targets.error;

  return (
    <GuardedModal isOpen title="Use on invoice / استعمال على فاتورة" busy={save.saving} onClose={onClose}>
      <RecordBranchLine branchId={row.branchId} />
      <form className="space-y-4" onSubmit={submit}>
        <Facts rows={[who(row)[0]!, ['Available / المتاح', money(row.free, row.currency)]]} />
        <QueryState pending={pending} error={failed} retry={() => { void invoices.refetch(); void targets.refetch(); }} />
        {!pending && !failed && (undelivered.length + others.length === 0
          ? <p className="text-sm text-slate-600">This customer has no open invoice. The deposit stays on their account. / لا توجد فاتورة مفتوحة لهذا الزبون. يبقى العربون في حسابه.</p>
          : (
            <Field label="Invoice or balance / الفاتورة أو الرصيد">
              <select className={fieldClass} required value={choice} onChange={(event) => choose(event.target.value)}>
                <option value="">Choose / اختر</option>
                {undelivered.length > 0 && (
                  <optgroup label="Not delivered yet / لم تُسلّم بعد">
                    {undelivered.map((item) => <option key={item.id} value={`invoice:${item.id}`}>{invoiceText(item)} · {formatMoney(item.balance, item.currency)} left</option>)}
                  </optgroup>
                )}
                {others.length > 0 && (
                  <optgroup label="Other open balances / أرصدة مفتوحة أخرى">
                    {others.map((item) => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.label} · {formatMoney(item.remainingAmount, item.currency)} left</option>)}
                  </optgroup>
                )}
              </select>
            </Field>
          ))}
        {target && (
          <Field label={`Amount in ${target.currency} / المبلغ`}>
            <input className={fieldClass} inputMode="decimal" required pattern={amountPattern(target.currency)} value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
        )}
        {target && target.currency !== row.currency && (
          <p className="text-sm text-slate-600">Today&apos;s official rate is used. / يُستعمل سعر الصرف الرسمي لليوم.</p>
        )}
        <p className="text-sm text-slate-600">No cash moves. / لا يتحرك أي نقد.</p>
        <FormError error={save.error} />
        <Button type="submit" size="lg" disabled={!invoiceId && !target} isLoading={save.saving}>Use deposit / استعمال العربون</Button>
      </form>
    </GuardedModal>
  );
}

function RemoveDeposit({ row, onClose }: WindowProps) {
  const save = useDepositSave(onClose);
  const onInvoice = (Number(row.left) - Number(row.free)).toFixed(2);
  return (
    <GuardedModal isOpen title="Remove from invoice / إزالة من الفاتورة" busy={save.saving} onClose={onClose}>
      <RecordBranchLine branchId={row.branchId} />
      <form className="space-y-4" onSubmit={save.submit(() => ({ path: `deposits/${row.id}/release`, body: row.invoice?.orderId && !row.invoice.delivered ? { salesOrderId: row.invoice.orderId } : {} }))}>
        <Facts rows={who(row)} />
        <p className="text-sm leading-6 text-slate-700">
          The {formatMoney(onInvoice, row.currency)} goes back to the customer&apos;s account. No cash moves. / يعود المبلغ إلى حساب الزبون. لا يتحرك أي نقد.
        </p>
        <FormError error={save.error} />
        <Button type="submit" size="lg" isLoading={save.saving}>Remove from invoice / إزالة من الفاتورة</Button>
      </form>
    </GuardedModal>
  );
}

function CancelDeposit({ row, onClose }: WindowProps) {
  const { user } = useTreasuryContext();
  const currencies = (['USD', 'LBP'] as const).filter((currency) => row.refund[currency]);
  const boxes = useTreasuryQuery<CashBox[]>('boxes', undefined, currencies.length > 0);
  const save = useDepositSave(onClose);
  const [chosen, setChosen] = useState<Partial<Record<Currency, string>>>({});
  const usable = (boxes.data ?? []).filter((box) => box.branchId === row.branchId && (box.kind !== 'CUSTODY' || box.ownerUserId === user?.id));
  const ready = currencies.every((currency) => chosen[currency]);
  const late = row.status === 'REFUND_NOT_RECORDED';
  const title = late ? 'Record the refund / تسجيل الرد' : 'Cancel and refund / إلغاء ورد المبلغ';

  const submit = save.submit(() => {
    if (!ready) return null;
    return row.kind === 'OLD_PREPAID'
      ? { path: `deposits/old/${row.id}/cancel`, body: { boxIds: chosen, refund: row.refund, requestId: save.requestId } }
      : { path: `deposits/${row.id}/cancel`, body: { boxId: chosen[row.currency], refund: row.refund[row.currency], requestId: save.requestId } };
  });

  return (
    <GuardedModal isOpen title={title} busy={save.saving} onClose={onClose}>
      <RecordBranchLine branchId={row.branchId} />
      <form className="space-y-4" onSubmit={submit}>
        <Facts rows={[
          ...who(row),
          ...currencies.map((currency): [string, ReactNode] => [
            currencies.length > 1 ? `Give back ${currency} / المبلغ المردود` : 'Give back / المبلغ المردود',
            money(row.refund[currency]!, currency),
          ]),
        ]} />
        {row.imported && <Warning>If the old system still shows this credit, the next import brings it back. / إذا بقي هذا الرصيد في النظام القديم فسيعيده الاستيراد التالي.</Warning>}
        {late && <Warning>Record this only if the money was not already recorded as returned. / سجّل هذا فقط إذا لم يُسجّل رد المبلغ من قبل.</Warning>}
        {currencies.length === 0
          ? <p className="text-sm text-slate-700">Nothing was paid, so no money moves. / لم يُدفع شيء، لذلك لا يتحرك أي مال.</p>
          : <>
            <QueryState pending={boxes.isPending} error={boxes.error} retry={() => void boxes.refetch()} />
            {currencies.map((currency) => (
              <BoxSelect key={currency} label={`Pay ${currency} from / الدفع من`} boxes={usable} currency={currency}
                value={chosen[currency] ?? ''} onChange={(id) => setChosen((current) => ({ ...current, [currency]: id }))} />
            ))}
          </>}
        <FormError error={save.error} />
        <Button type="submit" variant="danger" size="lg" disabled={!ready} isLoading={save.saving}>{title}</Button>
      </form>
    </GuardedModal>
  );
}

const Warning = ({ children }: { children: ReactNode }) =>
  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">{children}</p>;
