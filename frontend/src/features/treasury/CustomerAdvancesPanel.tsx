import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect, CurrencySelect, FormError, QueryState } from './ExtrasUI';
import { ChequeFields, emptyChequeDetails } from './ChequesPage';
import { DestinationField } from './DestinationField';
import { Field, fieldClass, Money, Panel, State, tableClass } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { AdvanceBalances, AdvanceTarget } from './extras-types';
import type { CashBox, Currency } from './types';
import { RecordBranchLine } from '../branches/scope/branch-ui';
type Advance = AdvanceBalances['advances'][number];

export function CustomerAdvancesPanel({
  customerId,
  storeCreditHeld,
  branchId,
}: {
  customerId: string;
  storeCreditHeld?: { USD: string; LBP: string };
  /** Named in the money dialogs when several branches are in view. */
  branchId?: string;
}) {
  const context = useTreasuryContext(),
    balances = useTreasuryQuery<AdvanceBalances>(`customers/${customerId}/advances`),
    [record, setRecord] = useState(false),
    [apply, setApply] = useState<Advance>(),
    [refund, setRefund] = useState<Advance>();
  if (!context.allowed) return <State kind="no-access" />;
  return (
    <Panel
      title="Customer advances / سلف الزبون"
      action={
        <Button
          size="lg"
          disabled={!context.canWrite}
          icon={<Plus />}
          onClick={() => setRecord(true)}
        >
          Record advance / تسجيل سلفة
        </Button>
      }
    >
      <p className="mb-4 text-sm leading-6 text-slate-600">
        Advances are money already received. They stay separate from debts and return credit until
        applied. / السلف مبالغ قُبضت مسبقًا وتبقى منفصلة عن الديون ورصيد المرتجعات حتى استعمالها.
      </p>
      <QueryState
        pending={!context.enabled || balances.isPending}
        error={balances.error}
        retry={() => void balances.refetch()}
      />
      {balances.data && !balances.error && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
              <h3 className="text-sm font-semibold text-emerald-900">
                Advance held / السلف المحتفظ بها
              </h3>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                <Money
                  value={balances.data.held.USD}
                  currency="USD"
                  className="text-xl text-emerald-800"
                />
                <Money
                  value={balances.data.held.LBP}
                  currency="LBP"
                  className="text-xl text-emerald-800"
                />
              </div>
              <p className="mt-2 text-xs text-slate-600">
                Saved USD value / القيمة المحفوظة بالدولار:{' '}
                <Money value={balances.data.heldUsd} currency="USD" />
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-sm font-semibold text-slate-700">
                Store credit from returns / رصيد من المرتجعات
              </h3>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                <Money value={storeCreditHeld?.USD ?? '0.00'} currency="USD" />
                <Money value={storeCreditHeld?.LBP ?? '0'} currency="LBP" />
              </div>
            </div>
          </div>
          {!balances.data.advances.length ? (
            <p className="mt-5 text-sm text-slate-600">
              No advances recorded yet / لا توجد سلف مسجّلة بعد
            </p>
          ) : (
            <details className="mt-5">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-brand-700">
                Advance history / سجل السلف ({balances.data.advances.length})
              </summary>
              <div
                className="overflow-x-auto"
                role="region"
                aria-label="Customer advances / سلف الزبون"
                tabIndex={0}
              >
                <table className={tableClass}>
                  <thead>
                    <tr>
                      {[
                        'Received / المقبوض',
                        'Date / التاريخ',
                        'Held / المتبقي',
                        'Actions / الإجراءات',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {balances.data.advances.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Money value={row.amountReceived} currency={row.currency} />
                          <p className="mt-1 text-xs text-slate-500">
                            {row.payment?.paymentMethod ?? 'Receipt / قبض'}
                            {row.payment?.voidedAt ? ' · Voided / ملغى' : ''}
                          </p>
                        </td>
                        <td>
                          <bdi>{treasuryDate(row.businessDate)}</bdi>
                        </td>
                        <td>
                          <Money value={row.heldAmount} currency={row.currency} />
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-2">
                            {context.canWrite && Number(row.heldAmount) > 0 && (
                              <Button variant="secondary" size="lg" onClick={() => setApply(row)}>
                                Apply / استعمال
                              </Button>
                            )}
                            {context.admin && context.canWrite && row.canRefund && (
                              <Button variant="ghost" size="lg" onClick={() => setRefund(row)}>
                                Refund / ردّ
                              </Button>
                            )}
                            {row.payment?.paymentMethod === 'CHECK' &&
                              !row.canRefund &&
                              Number(row.heldAmount) > 0 && (
                                <span className="max-w-xs text-xs leading-5 text-slate-600">
                                  Cash refunds after clearing / الردّ النقدي بعد التحصيل
                                </span>
                              )}
                          </div>
                          {!!row.applications.length && (
                            <details className="mt-3 text-xs">
                              <summary className="cursor-pointer py-2">
                                Applications / الاستعمالات ({row.applications.length})
                              </summary>
                              <ul className="space-y-2">
                                {row.applications.map((app) => (
                                  <li key={app.id}>
                                    <bdi>{treasuryDate(app.businessDate)}</bdi> ·{' '}
                                    <Money value={app.amount} currency={app.currency} />
                                    {app.voidedAt ? ' · Voided / ملغى' : ''}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {!!row.refunds.length && (
                            <p className="mt-2 text-xs text-slate-500">
                              Refunds / الردود: {row.refunds.length}
                            </p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
      {record && <ReceiveAdvanceDialog branchId={branchId} customerId={customerId} onClose={() => setRecord(false)} />}
      {apply && (
        <ApplyAdvanceDialog
          branchId={branchId}
          customerId={customerId}
          advance={apply}
          onClose={() => setApply(undefined)}
        />
      )}
      {refund && (
        <RefundAdvanceDialog
          branchId={branchId}
          customerId={customerId}
          advance={refund}
          onClose={() => setRefund(undefined)}
        />
      )}
    </Panel>
  );
}
function ReceiveAdvanceDialog({
  customerId,
  onClose,
  branchId,
}: {
  branchId?: string;
  customerId: string;
  onClose: () => void;
}) {
  const context = useTreasuryContext(),
    mutation = useTreasuryMutation(),
    [currency, setCurrency] = useState<Currency>('USD'),
    [method, setMethod] = useState('CASH'),
    [boxId, setBoxId] = useState<string>(),
    [cheque, setCheque] = useState(emptyChequeDetails),
    [requestId] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await mutation.mutateAsync({
        path: `customers/${customerId}/advances`,
        body: {
          amount: String(data.get('amount')),
          currency,
          paymentMethod: method,
          businessDate: String(data.get('businessDate')),
          requestId,
          ...(boxId ? { boxId } : {}),
          ...(String(data.get('note')).trim() ? { note: String(data.get('note')).trim() } : {}),
          ...(method === 'CHECK' ? { cheque } : {}),
        },
      });
      onClose();
    } catch {
      /* displayed below */
    }
  }
  return (
    <GuardedModal
      isOpen
      title="Record customer advance / تسجيل سلفة الزبون"
      size="lg"
      busy={mutation.isPending}
      onClose={onClose}
    >
      <RecordBranchLine branchId={branchId} />
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <CurrencySelect
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              setBoxId(undefined);
            }}
          />
          <Field label="Amount received / المبلغ المقبوض">
            <input
              name="amount"
              className={fieldClass}
              inputMode="decimal"
              required
              pattern={currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?'}
            />
          </Field>
          <Field label="Business date / التاريخ">
            <input
              name="businessDate"
              type="date"
              required
              className={fieldClass}
              readOnly={!context.admin}
              defaultValue={todayAsBusinessDate()}
            />
          </Field>
          <Field label="Payment method / طريقة الدفع">
            <select
              value={method}
              onChange={(event) => {
                setMethod(event.target.value);
                setBoxId(undefined);
              }}
              className={fieldClass}
            >
              <option value="CASH">Cash / نقدي</option>
              <option value="CARD">Card / بطاقة</option>
              <option value="BANK_TRANSFER">Bank transfer / تحويل مصرفي</option>
              <option value="CHECK">Cheque / شيك</option>
              <option value="OTHER">Other / أخرى</option>
            </select>
          </Field>
        </div>
        {method === 'CHECK' ? (
          <ChequeFields value={cheque} onChange={setCheque} />
        ) : (
          <DestinationField method={method} currency={currency} value={boxId} onChange={setBoxId} />
        )}
        <p className="text-sm leading-6 text-slate-600">
          Cash enters the recorder’s custody. A received cheque enters its wallet and may be applied
          before clearing; cash refunds wait for clearing. / يدخل النقد في عهدة المسجّل والشيك في
          محفظته. يمكن استعمال السلفة قبل التحصيل، أما الردّ النقدي فينتظر التحصيل.
        </p>
        <Field label="Note (optional) / ملاحظة (اختياري)">
          <textarea name="note" className={fieldClass} maxLength={1000} dir="auto" />
        </Field>
        <FormError error={mutation.error} />
        <Button size="lg" type="submit" isLoading={mutation.isPending}>
          Record receipt / تسجيل القبض
        </Button>
      </form>
    </GuardedModal>
  );
}
function ApplyAdvanceDialog({
  customerId,
  advance,
  onClose,
  branchId,
}: {
  branchId?: string;
  customerId: string;
  advance: Advance;
  onClose: () => void;
}) {
  const targets = useTreasuryQuery<AdvanceTarget[]>(`customers/${customerId}/advance-targets`),
    mutation = useTreasuryMutation(),
    [selected, setSelected] = useState(''),
    [requestId] = useState(() => crypto.randomUUID());
  const target = targets.data?.find((row) => `${row.kind}:${row.id}` === selected);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;
    const data = new FormData(event.currentTarget);
    const field = { debt: 'debtId', installment: 'installmentId', sale: 'salesOrderId' }[
      target.kind
    ];
    try {
      await mutation.mutateAsync({
        path: `customers/${customerId}/advances/${advance.id}/apply`,
        body: { amount: String(data.get('amount')), requestId, [field]: target.id },
      });
      onClose();
    } catch {
      /* displayed below */
    }
  }
  return (
    <GuardedModal
      isOpen
      title="Apply customer advance / استعمال سلفة الزبون"
      size="lg"
      busy={mutation.isPending}
      onClose={onClose}
    >
      <RecordBranchLine branchId={branchId} />
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-slate-600">
          Advance available / السلفة المتاحة:{' '}
          <Money value={advance.heldAmount} currency={advance.currency} />
        </p>
        <QueryState
          pending={targets.isPending}
          error={targets.error}
          retry={() => void targets.refetch()}
        />
        {targets.data && !targets.data.length && <State kind="empty" />}
        <Field label="Obligation to settle / المبلغ المطلوب تسديده">
          <select
            className={fieldClass}
            required
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Choose an open balance / اختر رصيدًا مفتوحًا</option>
            {targets.data?.map((row) => (
              <option key={`${row.kind}:${row.id}`} value={`${row.kind}:${row.id}`}>
                {
                  { debt: 'Debt / دين', installment: 'Installment / قسط', sale: 'Sale / مبيع' }[
                    row.kind
                  ]
                }{' '}
                · {row.label} · {row.remainingAmount} {row.currency}
              </option>
            ))}
          </select>
        </Field>
        {target && (
          <>
            <p className="text-sm">
              Open balance / الرصيد المفتوح:{' '}
              <Money value={target.remainingAmount} currency={target.currency} />
            </p>
            <Field label={`Amount to settle in ${target.currency} / المبلغ المسدّد بعملة الالتزام`}>
              <input
                key={selected}
                name="amount"
                className={fieldClass}
                inputMode="decimal"
                required
                pattern={target.currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?'}
              />
            </Field>
            {target.currency !== advance.currency && (
              <p className="rounded-lg bg-brand-50 p-3 text-sm leading-6 text-brand-800">
                The saved application uses today’s official rate. / يُحفظ الاستعمال بسعر الصرف
                الرسمي لليوم.
              </p>
            )}
          </>
        )}
        <p className="text-sm text-slate-600">
          No cash moves when an advance is applied. / لا يتحرك أي نقد عند استعمال السلفة.
        </p>
        <FormError error={mutation.error} />
        <Button type="submit" size="lg" disabled={!target} isLoading={mutation.isPending}>
          Apply advance / استعمال السلفة
        </Button>
      </form>
    </GuardedModal>
  );
}
function RefundAdvanceDialog({
  customerId,
  advance,
  onClose,
  branchId,
}: {
  branchId?: string;
  customerId: string;
  advance: Advance;
  onClose: () => void;
}) {
  const context = useTreasuryContext(),
    boxes = useTreasuryQuery<CashBox[]>('boxes'),
    mutation = useTreasuryMutation(),
    [boxId, setBoxId] = useState(''),
    [requestId] = useState(() => crypto.randomUUID());
  return (
    <GuardedModal
      isOpen
      title="Refund customer advance / ردّ سلفة الزبون"
      busy={mutation.isPending}
      onClose={onClose}
    >
      <RecordBranchLine branchId={branchId} />
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          try {
            await mutation.mutateAsync({
              path: `customers/${customerId}/advances/${advance.id}/refund`,
              body: {
                amount: String(data.get('amount')),
                boxId,
                requestId,
                businessDate: String(data.get('businessDate')),
                reason: String(data.get('reason')),
              },
            });
            onClose();
          } catch {
            /* displayed below */
          }
        }}
      >
        <p>
          Available / المتاح: <Money value={advance.heldAmount} currency={advance.currency} />
        </p>
        <QueryState
          pending={boxes.isPending}
          error={boxes.error}
          retry={() => void boxes.refetch()}
        />
        <BoxSelect
          boxes={(boxes.data ?? []).filter(
            (box) => box.kind !== 'CUSTODY' || box.ownerUserId === context.user?.id
          )}
          currency={advance.currency}
          value={boxId}
          onChange={setBoxId}
        />
        <Field label={`Refund amount / المبلغ المردود ${advance.currency}`}>
          <input name="amount" required inputMode="decimal" className={fieldClass} />
        </Field>
        <Field label="Business date / التاريخ">
          <input
            name="businessDate"
            type="date"
            required
            defaultValue={todayAsBusinessDate()}
            min={advance.businessDate.slice(0, 10)}
            className={fieldClass}
          />
        </Field>
        <Field label="Reason / السبب">
          <textarea name="reason" required maxLength={1000} className={fieldClass} dir="auto" />
        </Field>
        <FormError error={mutation.error} />
        <Button
          type="submit"
          variant="danger"
          size="lg"
          disabled={!boxId}
          isLoading={mutation.isPending}
        >
          Record refund / تسجيل الردّ
        </Button>
      </form>
    </GuardedModal>
  );
}
