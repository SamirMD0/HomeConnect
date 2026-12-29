import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Card, DetailHeader, FactGroup, Button } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect } from './ExtrasUI';
import {
  amountError, balanceAfter, boxRows, DateInput, ExtrasGate, FieldError, FiguresFailed, FormLayout, LeaveAsk, NeedsBranch,
  NoteInput, ReadProblem, SaveError, Summary, useBackTo,
} from './extras-page';
import { Field, fieldClass, Money, State, VoucherLink } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { suppliersApi } from '../suppliers/api/suppliers.api';
import type { SupplierSummary } from '../suppliers/types/supplier.types';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import {
  chequeActionLabels, chequeActions, ChequePhotos, ChequeStatusBadge, chequeStatusLabels, isOverdue,
  type ChequeAction,
} from './ChequesPage';
import type { CashBox } from './types';
import type { ChequeRecord } from './extras-types';

const LIST = '/treasury/cheques';
const TITLES: Record<ChequeAction, string> = {
  deposit: 'Deposit cheque / إيداع الشيك',
  clear: 'Confirm clearing / تأكيد التحصيل',
  bounce: 'Cheque bounced / ارتجاع الشيك',
  return: 'Return cheque to customer / إعادة الشيك للزبون',
  cancel: 'Cancel written cheque / إلغاء الشيك المحرّر',
};

export function ChequeDetailPage() {
  const { chequeId = '' } = useParams();
  return (
    <ExtrasGate>
      <ChequeDetail key={chequeId} id={chequeId} />
    </ExtrasGate>
  );
}

function ChequeDetail({ id }: { id: string }) {
  const context = useTreasuryContext();
  const back = useBackTo(LIST);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const query = useTreasuryQuery<ChequeRecord>(`cheques/${id}`);
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const mutation = useTreasuryMutation();
  const cheque = query.data;
  const retry = () => {
    void query.refetch();
    void boxes.refetch();
  };
  const backLink = { to: back.to, label: 'Cheques / الشيكات' };
  const choose = (action: string) => {
    mutation.reset();
    setParams(action ? { action } : {}, { replace: true, state: location.state });
  };
  if (!cheque)
    return (
      <>
        <DetailHeader backTo={back.to} backLabel={backLink.label} title="Cheque / شيك" />
        {query.error ? <ReadProblem error={query.error} retry={retry} back={backLink} /> : <State kind="loading" />}
      </>
    );
  const actions = context.canWrite ? chequeActions(cheque) : [];
  const action = actions.find((item) => item === params.get('action'));
  return (
    <>
      <DetailHeader
        backTo={back.to}
        backLabel={backLink.label}
        title={<>Cheque / شيك <bdi>{cheque.number}</bdi></>}
        status={<ChequeStatusBadge status={cheque.status} />}
        actions={
          !action && actions.length ? (
            <>
              {actions.map((item) => (
                <Button key={item} variant={item === 'deposit' || item === 'clear' ? 'primary' : 'secondary'} onClick={() => choose(item)}>
                  {chequeActionLabels[item]}
                </Button>
              ))}
            </>
          ) : undefined
        }
      />
      {query.error && <RefreshFailed onRetry={retry} />}
      {!context.canWrite && <NeedsBranch />}
      {action ? (
        boxes.data ? (
          <Decision
            key={action}
            cheque={cheque}
            action={action}
            boxes={boxes.data}
            mutation={mutation}
            close={() => choose('')}
            refresh={retry}
          />
        ) : boxes.error ? (
          <ReadProblem error={boxes.error} retry={retry} />
        ) : (
          <State kind="loading" />
        )
      ) : (
        // The action is no longer offered: say why the save was refused.
        <SaveError error={mutation.error} />
      )}
      <FactGroup
        title="Cheque / الشيك"
        facts={[
          { label: 'Amount / المبلغ', value: <Money value={cheque.amount} currency={cheque.currency} /> },
          { label: 'Direction / الاتجاه', value: cheque.direction === 'IN' ? 'Received / مقبوض' : 'Written / محرّر' },
          { label: 'Bank / المصرف', value: <bdi>{cheque.bankName}</bdi> },
          { label: 'Drawer or payee / الساحب أو المستفيد', value: <bdi>{cheque.partyName}</bdi> },
          cheque.direction === 'IN'
            ? { label: 'Customer / الزبون', value: cheque.customer ? <bdi>{cheque.customer.name}</bdi> : null }
            : { label: 'Supplier / المورد', value: cheque.supplier ? <bdi>{cheque.supplier.name}</bdi> : null },
          { label: 'Branch / الفرع', value: cheque.branch.name },
          { label: 'Issue date / تاريخ الإصدار', value: <bdi>{treasuryDate(cheque.issueDate)}</bdi> },
          {
            label: 'Due date / تاريخ الاستحقاق',
            value: (
              <span className="flex flex-wrap gap-x-3">
                <bdi>{treasuryDate(cheque.dueDate)}</bdi>
                {isOverdue(cheque) && <span className="font-semibold text-red-700">Overdue / متأخر</span>}
              </span>
            ),
          },
        ]}
      />
      <Card dense className="space-y-3">
        <h2 className="text-base font-semibold">Cheque image / صورة الشيك</h2>
        <ChequePhotos cheque={cheque} />
      </Card>
      <Card dense className="space-y-3">
        <h2 className="text-base font-semibold">Status history / سجل الحالة</h2>
        <ol className="space-y-3 border-s border-slate-300 ps-4">
          {cheque.history.map((item) => (
            <li key={item.id}>
              <p className="text-sm font-semibold">{chequeStatusLabels[item.toStatus]}</p>
              <p className="text-xs text-slate-500">
                <bdi>{treasuryDate(item.businessDate)}</bdi> · <bdi>{item.changedBy.fullName}</bdi>
              </p>
              {item.reason && (
                <p className="user-text text-sm text-slate-700" dir="auto">{item.reason}</p>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-4 text-sm">
          {cheque.depositVoucherId && <VoucherLink id={cheque.depositVoucherId}>Deposit voucher / سند الإيداع</VoucherLink>}
          {cheque.clearingVoucherId && cheque.clearingVoucherId !== cheque.depositVoucherId && (
            <VoucherLink id={cheque.clearingVoucherId}>Bank payout / سند الصرف المصرفي</VoucherLink>
          )}
        </div>
      </Card>
    </>
  );
}

function Decision({ cheque, action, boxes, mutation, close, refresh }: {
  cheque: ChequeRecord;
  action: ChequeAction;
  boxes: CashBox[];
  mutation: ReturnType<typeof useTreasuryMutation>;
  close: () => void;
  refresh: () => void;
}) {
  const once = useSingleSubmit();
  const today = todayAsBusinessDate();
  const [businessDate, setBusinessDate] = useState(today);
  const [bankBoxId, setBankBoxId] = useState(cheque.bankBoxId ?? '');
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState(false);
  const [feeAmount, setFeeAmount] = useState('');
  const [feeBoxId, setFeeBoxId] = useState('');
  const [feeNote, setFeeNote] = useState('');
  const [tried, setTried] = useState(false);
  const needsBank = action === 'deposit' || (action === 'clear' && cheque.direction === 'OUT');
  const hasNote = action === 'bounce' || action === 'return' || action === 'cancel';
  const canFee = action === 'bounce' && cheque.direction === 'IN';
  const leave = useLeaveWarning(
    Boolean(reason || feeAmount || feeBoxId || feeNote || businessDate !== today || bankBoxId !== (cheque.bankBoxId ?? '')),
    undefined,
    true
  );
  // Undoing a written cheque puts its amount back on what the shop owes.
  const supplier = useQuery<SupplierSummary>({
    queryKey: ['supplier', cheque.supplierId, 'cheque-summary'],
    queryFn: () => suppliersApi.summary(cheque.supplierId!),
    enabled: hasNote && Boolean(cheque.supplierId),
  });
  const branchBoxes = boxes.filter((box) => box.branchId === cheque.branchId);
  const bank = boxes.find((box) => box.id === bankBoxId);
  const feeBox = boxes.find((box) => box.id === feeBoxId);
  const errors = {
    date: businessDate ? '' : 'Choose a date / اختر التاريخ',
    bank: needsBank && !bankBoxId ? 'Choose the bank box / اختر الصندوق المصرفي' : '',
    fee: fee ? amountError(feeAmount, cheque.currency) : '',
    feeBox: fee && !feeBoxId ? 'Choose a funds box / اختر صندوقاً' : '',
  };
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    try {
      await mutation.mutateAsync({
        path: `cheques/${cheque.id}/${action}`,
        body: {
          businessDate,
          ...(needsBank ? { bankBoxId } : {}),
          ...(hasNote ? { reason } : {}),
          ...(fee && canFee ? { bankFee: { amount: feeAmount, boxId: feeBoxId, note: feeNote || undefined } } : {}),
        },
      });
      close();
    } catch {
      // Someone else may have changed the cheque: show its new state beside the message.
      refresh();
      if (cheque.supplierId) void supplier.refetch();
    }
  });
  // Money moves into the bank box when a received cheque clears, and out of it for a written one.
  const moves = action === 'clear' ? (cheque.direction === 'OUT' ? bank : boxes.find((box) => box.id === cheque.bankBoxId)) : undefined;
  const after = moves && balanceAfter(moves.balance, cheque.amount, cheque.currency, cheque.direction === 'OUT' ? 'out' : 'in');
  const feeAfter = fee && feeBox && balanceAfter(feeBox.spendableBalance, feeAmount, cheque.currency, 'out');
  const rows: [string, ReactNode][] = [
    ['Amount / المبلغ', <Money key="a" value={cheque.amount} currency={cheque.currency} />],
    ['Branch / الفرع', cheque.branch.name],
  ];
  if (action === 'deposit') rows.push(['Bank box / الصندوق المصرفي', bank?.name]);
  if (moves)
    rows.push(
      ['Box / الصندوق', moves.name],
      ['Balance now / الرصيد الحالي', <Money key="b" value={moves.balance} currency={moves.currency} />],
      ['Balance after / الرصيد بعد', after ? <Money key="c" value={after} currency={moves.currency} /> : null]
    );
  if (hasNote && cheque.direction === 'IN') {
    rows.push(['Customer / الزبون', cheque.customer?.name]);
    for (const [index, debt] of (cheque.undo?.owed ?? []).entries())
      rows.push([
        'Customer owes again / يعود ديناً على الزبون',
        <span key={index} className="block text-end">
          <span className="user-text block font-normal" dir="auto">{debt.label}</span>
          <Money value={debt.amount} currency={debt.currency} />
        </span>,
      ]);
    if (cheque.undo?.deposit)
      rows.push(['Deposit removed / تُلغى الدفعة المسبقة', <Money key="u" value={cheque.undo.deposit.amount} currency={cheque.undo.deposit.currency} />]);
    rows.push(...boxRows(boxes.find((box) => box.id === cheque.walletBoxId), cheque.amount, 'out'));
  }
  if (hasNote && cheque.direction === 'OUT') {
    const owed = supplier.data?.balanceByCurrency?.[cheque.currency];
    const owedAfter = balanceAfter(owed, cheque.amount, cheque.currency, 'in');
    rows.push(
      ['Supplier / المورد', cheque.supplier?.name],
      ['Shop owes now / المستحق الآن', owed ? <Money key="o" value={owed} currency={cheque.currency} /> : null],
      ['Shop owes after / المستحق بعد', owedAfter ? <Money key="p" value={owedAfter} currency={cheque.currency} /> : null]
    );
  }
  if (feeBox && feeAfter)
    rows.push(['Fee box after / صندوق الرسم بعد', <Money key="d" value={feeAfter} currency={feeBox.currency} />]);
  return (
    <form onSubmit={submit} noValidate>
      <FormLayout summary={<><Summary rows={rows} />{supplier.isError && <FiguresFailed retry={() => void supplier.refetch()} />}</>}>
        <Card dense className="space-y-4">
          <h2 className="text-base font-semibold">{TITLES[action]}</h2>
          <DateInput label="Business date / التاريخ" value={businessDate} onChange={setBusinessDate} />
          <FieldError message={tried ? errors.date : ''} />
          {needsBank && (
            <>
              <BoxSelect
                boxes={branchBoxes.filter((box) => box.kind === 'BANK')}
                currency={cheque.currency}
                value={bankBoxId}
                onChange={setBankBoxId}
                label="Bank box / الصندوق المصرفي"
              />
              <FieldError message={tried ? errors.bank : ''} />
            </>
          )}
          {action === 'deposit' && (
            <p className="text-sm text-slate-600">
              The cheque stays in the posted wallet balance until clearing. Its amount is reserved. / يبقى الشيك ضمن رصيد المحفظة المرحّل حتى التحصيل ويُحجز مبلغه.
            </p>
          )}
          {action === 'clear' && cheque.direction === 'OUT' && (
            <p className="text-sm text-slate-600">
              The bank balance goes down on this clearing date. / ينخفض رصيد المصرف بتاريخ التحصيل هذا.
            </p>
          )}
          {hasNote && <NoteInput value={reason} onChange={setReason} />}
          {canFee && (
            <>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={fee} onChange={(event) => setFee(event.target.checked)} />
                Record a bank fee / تسجيل رسم مصرفي
              </label>
              {fee && (
                <div className="space-y-3">
                  <Field label="Fee amount / قيمة الرسم">
                    <input className={fieldClass} inputMode="decimal" value={feeAmount} onChange={(event) => setFeeAmount(event.target.value.trim())} />
                  </Field>
                  <FieldError message={tried || feeAmount ? errors.fee : ''} />
                  <BoxSelect boxes={branchBoxes} currency={cheque.currency} value={feeBoxId} onChange={setFeeBoxId} />
                  <FieldError message={tried ? errors.feeBox : ''} />
                  <NoteInput label="Fee note (optional) / ملاحظة الرسم (اختياري)" value={feeNote} onChange={setFeeNote} />
                </div>
              )}
            </>
          )}
        </Card>
        <SaveError error={mutation.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="lg" disabled={mutation.isPending} onClick={() => leave.ask(close)}>
            Back / رجوع
          </Button>
          <Button type="submit" size="lg" variant={hasNote ? 'danger' : 'primary'} isLoading={mutation.isPending}>
            {TITLES[action]}
          </Button>
        </div>
      </FormLayout>
      <LeaveAsk leave={leave} />
    </form>
  );
}
