import { useId, useSyncExternalStore } from 'react';
import { useTreasuryContext, useTreasuryQuery } from './hooks';
import type { Currency, Destination } from './types';
import { fieldClass } from './TreasuryUI';
import { getRecordBranch, subscribeRecordBranch } from '../branches/scope/branch-scope-store';
export function DestinationField({
  method,
  currency = 'USD',
  value,
  onChange,
  direction = 'receipt',
}: {
  method: string;
  currency?: Currency;
  value?: string;
  onChange: (id: string | undefined) => void;
  direction?: 'receipt' | 'refund' | 'supplier' | 'reversal';
}) {
  const { admin, user, enabled, scope } = useTreasuryContext();
  const id = useId();
  const query = useTreasuryQuery<Destination[]>('destinations', { currency });
  const recordBranch = useSyncExternalStore(subscribeRecordBranch, getRecordBranch, getRecordBranch);
  const branchId =
    recordBranch ??
    (scope?.selection?.kind === 'branch' ? scope.selection.branchId : undefined);
  const boxes = (query.data ?? []).filter((box) => box.branchId === branchId);
  const bank = ['CARD', 'BANK_TRANSFER', 'CHECK', 'CHEQUE'].includes(method);
  const selectable = admin && (direction !== 'receipt' || bank || method === 'OTHER');
  const choices = boxes.filter((box) =>
    bank
      ? box.kind === 'BANK'
      : direction === 'refund'
        ? box.kind === 'BRANCH_CASH' || (box.kind === 'CUSTODY' && box.ownerUserId === user?.id)
        : direction === 'reversal' || direction === 'supplier'
          ? true
          : method === 'OTHER'
  );
  const defaultBank = boxes.find((box) => box.kind === 'BANK');
  return (
    <div className="space-y-2 rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm">
      <p className="font-semibold text-slate-900">
        {direction === 'receipt'
          ? 'Money goes to / يدخل المال إلى'
          : 'Money comes from / يخرج المال من'}{' '}
        · {currency}
      </p>
      {!enabled || !branchId ? (
        <p className="text-slate-600">Select a branch to see the box / اختر فرعاً لعرض الصندوق</p>
      ) : query.isPending ? (
        <p role="status">Loading destination / تحميل الوجهة…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load boxes / تعذّر تحميل الصناديق.{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Retry / إعادة المحاولة
          </button>
        </p>
      ) : (
        <>
          {selectable && choices.length > 0 && (
            <>
              <label htmlFor={id} className="block">
                {method === 'OTHER' && direction === 'receipt'
                  ? 'Choose a box (required) / اختر صندوقاً (مطلوب)'
                  : 'Box / الصندوق'}
              </label>
              <select
                id={id}
                className={fieldClass}
                value={value ?? ''}
                onChange={(e) => onChange(e.target.value || undefined)}
                required={method === 'OTHER' && direction === 'receipt'}
              >
                <option value="">
                  {direction === 'reversal'
                    ? 'Original box / الصندوق الأصلي'
                    : bank
                      ? `Default / الافتراضي: ${defaultBank?.name ?? 'No bank'}`
                      : method === 'OTHER' && direction === 'receipt'
                        ? 'Choose a box / اختر صندوقاً'
                        : 'My custody / عهدتي'}
                </option>
                {choices.map((box) => (
                  <option key={box.id} value={box.id}>
                    {box.name} · {currency}
                  </option>
                ))}
              </select>
            </>
          )}
          {bank && !defaultBank ? (
            <p role="alert" className="text-red-800">
              No active bank box in {currency}. Ask an admin to create one. / لا يوجد صندوق مصرفي
              نشط بهذه العملة. اطلب من المسؤول إنشاءه.
            </p>
          ) : (
            !selectable && (
              <p className="text-slate-700">
                {bank ? (
                  <bdi dir="auto">{defaultBank?.name}</bdi>
                ) : (
                  'Your own custody / عهدتك الشخصية'
                )}
              </p>
            )
          )}
          {!bank && direction === 'receipt' && (
            <p className="text-slate-600">
              Cash stays with the recording user until a handover is confirmed. / يبقى النقد مع
              مسجّل الدفعة حتى تأكيد التسليم.
            </p>
          )}
        </>
      )}
    </div>
  );
}
