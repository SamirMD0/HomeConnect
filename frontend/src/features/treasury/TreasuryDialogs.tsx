import { useEffect, useId, useRef, useState } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { normalizeFinancialError } from '../customer-financial/utils/financial-form-errors';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import { useTreasuryMutation, useTreasuryQuery } from './hooks';
import { countDifference, treasuryDate } from './treasury-format';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import type { BoxAction } from './TreasuryViews';
import type { CashBox, ClosePreview, Destination, Person, Shortage, Voucher } from './types';
import { DestinationField } from './DestinationField';
import { useBusyLock } from '../updates/UpdateBusyContext';

export type MoneyDialog =
  | { action: Exclude<BoxAction, 'settings'>; box: CashBox; businessDate?: string }
  | { action: 'confirm' | 'reject'; voucher: Voucher }
  | { action: 'settle' | 'write-off'; shortage: Shortage };
const titles = {
  open: 'Open box / افتتاح الصندوق',
  adjust: 'Adjustment / تسوية',
  close: 'Close day / إقفال اليوم',
  handover: 'Hand over my cash / تسليم عهدتي',
  transfer: 'Transfer money / تحويل المال',
  confirm: 'Confirm received / تأكيد الاستلام',
  reject: 'Reject handover / رفض التسليم',
  settle: 'Receive shortage settlement / قبض تسديد العجز',
  'write-off': 'Write off staff shortage / شطب عجز الموظف',
};
export function MoneyDialog({ target, onClose }: { target: MoneyDialog; onClose: () => void }) {
  const [date, setDate] = useState(() =>
    'box' in target ? (target.businessDate ?? todayAsBusinessDate()) : todayAsBusinessDate()
  );
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [toBoxId, setToBoxId] = useState('');
  const [method, setMethod] = useState('CASH');
  const [paymentBox, setPaymentBox] = useState<string>();
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  const amountId = useId();
  const reasonId = useId();
  const destinationId = useId();
  const [countSnapshot, setCountSnapshot] = useState<{ expected: string; version: number }>();
  useBusyLock(
    `treasury-form-${amountId}`,
    true,
    'Treasury count or payment in progress / جرد أو حركة مالية قيد التنفيذ'
  );
  const mutation = useTreasuryMutation();
  const box = 'box' in target ? target.box : null;
  const currency =
    'box' in target
      ? target.box.currency
      : 'voucher' in target
        ? target.voucher.currency
        : target.shortage.currency;
  const preview = useTreasuryQuery<ClosePreview>(
    `boxes/${box?.id}/close-preview`,
    { date },
    target.action === 'close'
  );
  const destinations = useTreasuryQuery<Destination[]>(
    'destinations',
    { currency },
    target.action === 'handover' || target.action === 'transfer'
  );
  const expected =
    countSnapshot?.expected ??
    (target.action === 'close' ? preview.data?.expectedBalance : box?.balance);
  const difference = expected ? countDifference(amount, expected, currency) : null;
  const count = target.action === 'open' || target.action === 'close';
  const enterAmount =
    count ||
    target.action === 'adjust' ||
    target.action === 'handover' ||
    target.action === 'transfer';
  const transfer = target.action === 'handover' || target.action === 'transfer';
  const needsReason =
    target.action === 'adjust' ||
    target.action === 'reject' ||
    target.action === 'write-off' ||
    // Closing a day never asks for a reason (the PC records a fixed one for a difference).
    (target.action === 'open' && difference !== null && !/^0\.00$/.test(difference));
  const closing = target.action === 'close';
  const overdraft = box?.kind === 'BANK' && box.allowNegative;
  /** No cash to count: the day closes with the next one that has enough money. */
  const belowZero = closing && !overdraft && !!preview.data?.expectedBalance.startsWith('-');
  // One clear action: the count starts at what the box should hold; change it only if the cash differs.
  useEffect(() => {
    if (closing && preview.data && amount === '' && !countSnapshot)
      setAmount(
        currency === 'LBP'
          ? preview.data.expectedBalance.replace(/\.0+$/, '')
          : preview.data.expectedBalance
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing, preview.data]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  function focusField(event: React.MouseEvent, id: string) {
    event.preventDefault();
    document.getElementById(id)?.focus();
  }
  const choices = (destinations.data ?? []).filter(
    (item) =>
      item.id !== box?.id &&
      item.branchId === box?.branchId &&
      (target.action === 'handover' ? item.kind === 'BRANCH_CASH' : item.kind !== 'CUSTODY')
  );
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (belowZero) {
      setError(
        'The box was below zero that day. Close the next day that has enough money. / كان الرصيد تحت الصفر ذلك اليوم. أقفل أول يوم لاحق فيه مال كافٍ.'
      );
      return;
    }
    if (
      enterAmount &&
      (countDifference(amount, '0', currency) === null ||
        (target.action !== 'adjust' && !(count && overdraft) && amount.startsWith('-')) ||
        (!count && /^-?0(?:\.0{1,2})?$/.test(amount)))
    ) {
      setError(
        'Enter an exact amount; LBP uses whole pounds / أدخل مبلغاً صحيحاً؛ الليرة أعداد كاملة'
      );
      return;
    }
    if (needsReason && !reason.trim()) {
      setError('Enter a reason for this difference or decision / أدخل سبب الفرق أو القرار');
      return;
    }
    if (transfer && !toBoxId) {
      setError('Choose a receiving box / اختر الصندوق المستلم');
      return;
    }
    if (target.action === 'close' && (!preview.data || preview.isError || preview.isFetching)) {
      setError('Refresh the count preview before saving / حدّث معاينة الجرد قبل الحفظ');
      return;
    }
    try {
      let path: string;
      let body: unknown;
      if ('voucher' in target) {
        path = `handovers/${target.voucher.id}/${target.action}`;
        body = target.action === 'reject' ? { reason: reason.trim() } : {};
      } else if (target.action === 'write-off') {
        path = `shortages/${target.shortage.id}/write-off`;
        body = { businessDate: date, reason: reason.trim() };
      } else if (target.action === 'settle') {
        path = `shortages/${target.shortage.id}/settle`;
        body = { businessDate: date, method, ...(paymentBox ? { boxId: paymentBox } : {}) };
      } else if (target.action === 'handover' || target.action === 'transfer') {
        path = target.action === 'handover' ? 'handovers' : 'transfers';
        body = {
          fromBoxId: target.box.id,
          toBoxId,
          amount,
          businessDate: date,
          requestId,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        };
      } else if ('box' in target) {
        path = `boxes/${target.box.id}/${target.action === 'adjust' ? 'adjustments' : target.action}`;
        body = {
          businessDate: date,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(target.action === 'adjust'
            ? { amount, requestId }
            : {
                countedBalance: amount,
                expectedVersion:
                  countSnapshot?.version ??
                  (target.action === 'close' ? preview.data!.box.version : target.box.version),
              }),
        };
      } else return;
      await mutation.mutateAsync({ path, body });
      onClose();
    } catch (e) {
      setError(normalizeFinancialError(e).message);
    }
  }
  return (
    <Modal
      isOpen
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title={titles[target.action]}
      description={
        'box' in target
          ? target.box.name
          : 'voucher' in target
            ? target.voucher.number
            : target.shortage.user.fullName
      }
    >
      <form noValidate onSubmit={submit} className="space-y-5">
        {error && (
          <div
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            <p>{error}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              {enterAmount && (
                <a
                  href={`#${amountId}`}
                  onClick={(e) => focusField(e, amountId)}
                  className="underline"
                >
                  Review amount / راجع المبلغ
                </a>
              )}
              {needsReason && (
                <a
                  href={`#${reasonId}`}
                  onClick={(e) => focusField(e, reasonId)}
                  className="underline"
                >
                  Review reason / راجع السبب
                </a>
              )}
              {transfer && (
                <a
                  href={`#${destinationId}`}
                  onClick={(e) => focusField(e, destinationId)}
                  className="underline"
                >
                  Review destination / راجع الوجهة
                </a>
              )}
            </div>
          </div>
        )}
        {'voucher' in target && (
          <div className="rounded-lg bg-slate-50 p-4">
            <Money value={target.voucher.amount} currency={currency} />
            <p className="mt-2 text-sm">
              <bdi dir="auto">{target.voucher.fromBox?.name}</bdi> →{' '}
              <bdi dir="auto">{target.voucher.toBox?.name}</bdi>
            </p>
            {target.action === 'confirm' && (
              <p className="mt-2 text-sm text-slate-600">
                Confirm only after you receive this money. Closed dates move to today. / أكّد فقط
                بعد استلام المال. الحركات بتاريخ مقفل تُرحّل لليوم.
              </p>
            )}
          </div>
        )}
        {target.action === 'settle' && (
          <p className="rounded-lg bg-emerald-50 p-4 text-emerald-900">
            Full settlement / تسديد كامل:{' '}
            <Money value={target.shortage.amount} currency={currency} />
          </p>
        )}
        {!('voucher' in target) && (
          <Field label="Business date / تاريخ العمل">
            <input
              className={fieldClass}
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setAmount('');
                setCountSnapshot(undefined);
              }}
              required
            />
          </Field>
        )}
        {target.action === 'close' &&
          (preview.isPending ? (
            <State kind="loading" />
          ) : preview.isError ? (
            <State kind="error" retry={() => void preview.refetch()} />
          ) : (
            preview.data && (
              <div className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
                <p className="text-slate-700">
                  Count the money in this box for <bdi>{treasuryDate(date)}</bdi>. If it matches,
                  press Close day. After closing, that day is locked. / عُدّ المال في الصندوق؛ إذا
                  طابق اضغط إقفال اليوم.
                </p>
                <p>
                  In the box when the day started / في الصندوق أول اليوم:{' '}
                  <Money value={preview.data.openingBalance} currency={currency} />
                </p>
                <p>
                  Money in and out that day / حركة ذلك اليوم:{' '}
                  <Money value={preview.data.dayMovement} currency={currency} />
                </p>
                <p className="font-semibold">
                  Should be in the box / يجب أن يكون في الصندوق:{' '}
                  <Money value={expected ?? preview.data.expectedBalance} currency={currency} />
                </p>
                <p>
                  Reserved / محجوز:{' '}
                  <Money value={preview.data.reservedAmount} currency={currency} />
                </p>
                <Button
                  variant="link"
                  onClick={() => {
                    setAmount('');
                    setCountSnapshot(undefined);
                    void preview.refetch();
                  }}
                >
                  Refresh and recount / تحديث وإعادة العد
                </Button>
              </div>
            )
          ))}
        {target.action === 'open' && (
          <p className="rounded-lg bg-slate-50 p-4 text-sm">
            Expected before opening / المتوقع قبل الافتتاح:{' '}
            <Money value={box!.balance} currency={currency} />
          </p>
        )}
        {enterAmount && (
          <Field
            label={`${count ? 'Counted balance / الرصيد المعدود' : target.action === 'adjust' ? 'Signed adjustment (+ / −) / مبلغ التسوية بإشارته' : 'Amount / المبلغ'} (${currency})`}
            help={
              currency === 'LBP'
                ? 'Whole pounds only / ليرات كاملة فقط'
                : 'Up to two decimal places / منزلتان عشريتان كحد أقصى'
            }
          >
            <input
              id={amountId}
              dir="ltr"
              inputMode="decimal"
              className={fieldClass}
              value={amount}
              onChange={(e) => {
                if (count && !countSnapshot && expected !== undefined)
                  setCountSnapshot({
                    expected,
                    version: target.action === 'close' ? preview.data!.box.version : box!.version,
                  });
                setAmount(e.target.value);
                setError('');
              }}
              autoComplete="off"
              required
              aria-invalid={!!error && countDifference(amount, '0', currency) === null}
            />
          </Field>
        )}
        {count && difference !== null && (
          <div
            className={`rounded-lg p-4 ${difference.startsWith('-') ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}
            role="status"
          >
            <p>
              Difference / الفرق: <Money value={difference} currency={currency} />
            </p>
            {target.action === 'close' && difference.startsWith('-') && (
              <p className="mt-2 text-sm">
                Less money than expected: the missing amount is recorded as a shortage of the
                custody owner (or of whoever closes a branch box). / سيُسجّل عجز على صاحب العهدة أو
                مقفل صندوق الفرع.
              </p>
            )}
          </div>
        )}
        {transfer && (
          <>
            {destinations.isError ? (
              <State kind="error" retry={() => void destinations.refetch()} />
            ) : (
              <Field label="Receiving box / الصندوق المستلم">
                <select
                  id={destinationId}
                  className={fieldClass}
                  value={toBoxId}
                  onChange={(e) => setToBoxId(e.target.value)}
                  required
                >
                  <option value="">Choose a box / اختر صندوقاً</option>
                  {choices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.currency}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!destinations.isPending && !destinations.isError && !choices.length && (
              <p role="status" className="text-sm text-amber-900">
                No matching box. Ask an admin to create one. / لا يوجد صندوق مناسب. اطلب من المسؤول
                إنشاءه.
              </p>
            )}
            <p className="text-sm text-slate-600">
              {target.action === 'handover'
                ? 'Money stays in your custody and is reserved until the receiver confirms. / يبقى المال في عهدتك ومحجوزاً حتى يؤكد المستلم.'
                : 'Same currency only. This transfer posts immediately. / العملة نفسها فقط. يُرحّل التحويل فوراً.'}
            </p>
          </>
        )}
        {target.action === 'settle' && (
          <>
            <Field label="Method / الطريقة">
              <select
                className={fieldClass}
                value={method}
                onChange={(e) => {
                  setMethod(e.target.value);
                  setPaymentBox(undefined);
                }}
              >
                {['CASH', 'CARD', 'BANK_TRANSFER', 'CHECK', 'OTHER'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
            <DestinationField
              method={method}
              currency={currency}
              value={paymentBox}
              onChange={setPaymentBox}
            />
          </>
        )}
        {!closing && (
          <Field
            label={
              needsReason
                ? 'Reason (required) / السبب (مطلوب)'
                : 'Note (optional) / ملاحظة (اختيارية)'
            }
          >
            <textarea
              id={reasonId}
              dir="auto"
              className={fieldClass}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError('');
              }}
              rows={3}
              required={needsReason}
              maxLength={1000}
            />
          </Field>
        )}
        {box?.closedThrough && (
          <p className="text-sm text-slate-600">
            Closed through / مقفل حتى: <bdi>{treasuryDate(box.closedThrough)}</bdi>
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel / إلغاء
          </Button>
          <Button type="submit" isLoading={mutation.isPending}>
            {target.action === 'close'
              ? 'Close day / إقفال اليوم'
              : target.action === 'handover'
                ? 'Request handover / طلب تسليم'
                : 'Confirm / تأكيد'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function BoxSettingsDialog({ box, onClose }: { box?: CashBox; onClose: () => void }) {
  const [name, setName] = useState(box?.name ?? '');
  const [kind, setKind] = useState<'BRANCH_CASH' | 'BANK'>(
    box?.kind === 'BANK' ? 'BANK' : 'BRANCH_CASH'
  );
  const [currency, setCurrency] = useState(box?.currency ?? 'USD');
  const [active, setActive] = useState(box?.isActive ?? true);
  const [negative, setNegative] = useState(box?.allowNegative ?? false);
  const [keeper, setKeeper] = useState('');
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  const candidates = useTreasuryQuery<Array<Person & { id: string }>>(
    'keeper-candidates',
    undefined,
    !!box && box.kind !== 'CUSTODY'
  );
  const mutation = useTreasuryMutation();
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Enter a box name / أدخل اسم الصندوق');
      return;
    }
    try {
      await mutation.mutateAsync({
        path: box ? `boxes/${box.id}` : 'boxes',
        method: box ? 'patch' : 'post',
        body: box
          ? {
              name: name.trim(),
              isActive: active,
              ...(box.kind === 'BANK' ? { allowNegative: negative } : {}),
            }
          : { name: name.trim(), kind, currency, allowNegative: kind === 'BANK' && negative },
      });
      onClose();
    } catch (e) {
      setError(normalizeFinancialError(e).message);
    }
  }
  async function changeKeeper(id: string, remove = false) {
    setError('');
    try {
      await mutation.mutateAsync({
        path: `boxes/${box!.id}/keepers${remove ? `/${id}` : ''}`,
        method: remove ? 'delete' : 'post',
        body: remove ? undefined : { userId: id },
      });
      setKeeper('');
      onClose();
    } catch (e) {
      setError(normalizeFinancialError(e).message);
    }
  }
  return (
    <Modal
      isOpen
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title={box ? 'Box settings / إعدادات الصندوق' : 'Create box / إنشاء صندوق'}
    >
      <div className="space-y-5">
        {error && (
          <div
            role="alert"
            tabIndex={-1}
            ref={errorRef}
            className="rounded-lg bg-red-50 p-3 text-red-800"
          >
            {error}
          </div>
        )}
        <form onSubmit={save} className="space-y-4">
          <Field label="Name / الاسم">
            <input
              dir="auto"
              className={fieldClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={160}
              required
            />
          </Field>
          {!box && (
            <>
              <Field label="Kind / النوع">
                <select
                  className={fieldClass}
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as typeof kind);
                    setNegative(false);
                  }}
                >
                  <option value="BRANCH_CASH">Branch cash / نقد الفرع</option>
                  <option value="BANK">Bank / مصرف</option>
                </select>
              </Field>
              <Field label="Currency / العملة">
                <select
                  className={fieldClass}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as typeof currency)}
                >
                  <option>USD</option>
                  <option>LBP</option>
                </select>
              </Field>
            </>
          )}
          {box && (
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Active / نشط
            </label>
          )}
          {kind === 'BANK' && box?.kind !== 'CUSTODY' && (
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={negative}
                onChange={(e) => setNegative(e.target.checked)}
              />
              Allow bank overdraft / السماح بالسحب على المكشوف
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
              Cancel / إلغاء
            </Button>
            <Button type="submit" isLoading={mutation.isPending}>
              Save / حفظ
            </Button>
          </div>
        </form>
        {box && box.kind !== 'CUSTODY' && (
          <section className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="font-semibold">Keepers / أمناء الصندوق</h3>
            <p className="text-sm text-slate-600">
              Keepers can receive handovers and close this box. Branch access is required. / يستطيع
              الأمين استلام التسليمات وإقفال الصندوق ويجب أن يملك صلاحية الفرع.
            </p>
            {box.keepers.map((k) => (
              <div key={k.userId} className="flex items-center justify-between gap-3">
                <bdi dir="auto">{k.user.fullName}</bdi>
                <Button
                  variant="secondary"
                  disabled={mutation.isPending}
                  onClick={() => void changeKeeper(k.userId, true)}
                >
                  Remove / إزالة
                </Button>
              </div>
            ))}
            {candidates.isPending ? (
              <State kind="loading" />
            ) : candidates.isError ? (
              <State kind="error" retry={() => void candidates.refetch()} />
            ) : (
              <>
                <Field label="Add keeper / إضافة أمين">
                  <select
                    className={fieldClass}
                    value={keeper}
                    onChange={(e) => setKeeper(e.target.value)}
                  >
                    <option value="">Choose user / اختر مستخدماً</option>
                    {candidates.data
                      ?.filter((c) => !box.keepers.some((k) => k.userId === c.id))
                      .map((c) => (
                        <option value={c.id} key={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                  </select>
                </Field>
                <Button
                  variant="secondary"
                  disabled={!keeper || mutation.isPending}
                  onClick={() => void changeKeeper(keeper)}
                >
                  Add keeper / إضافة أمين
                </Button>
              </>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
