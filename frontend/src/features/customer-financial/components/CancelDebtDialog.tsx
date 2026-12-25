import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { useCancelDebt } from '../hooks/useFinancialMutations';
import {
  CancelFinancialRecordFormValues,
  cancelFinancialRecordSchema,
} from '../schemas/financial-mutation.schemas';
import { normalizeSaveError } from '../utils/financial-form-errors';
import { formatMoney } from '../utils/financial-format';
import { canCancelDebt } from '../utils/financial-auth';
import { inputClass, SubmitButton, TextField } from './CreateDebtForm';
import { DebtPaymentTarget } from './RecordDebtPaymentDialog';
import { buttonClasses } from '../../../components/ui/Button';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';

interface CancelDebtDialogProps {
  customerId: string;
  debt: DebtPaymentTarget;
  onSuccess: () => void;
}

export const CancelDebtDialog: React.FC<CancelDebtDialogProps> = ({
  customerId,
  debt,
  onSuccess,
}) => {
  const once = useSingleSubmit();
  const cancelDebt = useCancelDebt(customerId, debt.id);
  const [serverError, setServerError] = useState<string | null>(null);
  const isPrepaid = debt.kind === 'PREPAID_PURCHASE';
  const canCancel = canCancelDebt(debt.calculatedStatus ?? debt.status ?? '', debt.totalPaid, debt.kind);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CancelFinancialRecordFormValues>({
    resolver: zodResolver(cancelFinancialRecordSchema),
    defaultValues: { reason: '' },
  });

  const onSubmit = async (values: CancelFinancialRecordFormValues) => {
    setServerError(null);
    try {
      await cancelDebt.mutateAsync({
        reason: values.reason.trim(),
      });
      onSuccess();
    } catch (error) {
      const normalized = normalizeSaveError(error);
      setServerError(normalized.message);
      if (normalized.fieldErrors.reason) setError('reason', { message: normalized.fieldErrors.reason });
    }
  };

  // Its money must be given back too, and only the Deposits page does both.
  if (isPrepaid && Number(debt.totalPaid) > 0) {
    return (
      <div className="space-y-4 text-sm text-slate-700">
        <p className="user-text font-semibold text-slate-900" dir="auto">{debt.description}</p>
        <p>Cancel and refund this deposit from the Deposits page. / ألغِ هذا العربون ورد مبلغه من صفحة العربون.</p>
        <Link to="/prepaid" className={buttonClasses()}>Open Deposits / فتح العربون</Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(once(onSubmit))} className="space-y-5">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <div className="mb-2 flex items-center gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4" />
          Cancellation preserves history
        </div>
        <p className="user-text" dir="auto">
          This will cancel {debt.description}. Original amount {formatMoney(debt.originalAmount, debt.currency)},
          remaining balance {formatMoney(debt.remainingBalance, debt.currency)}. No payment or obligation history is deleted.
        </p>
      </div>
      {serverError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          {serverError}
        </div>
      )}
      {!canCancel ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          This debt has payment history. Void or reverse the related payments first, then cancel the debt if it still needs to be removed.
        </div>
      ) : (
        <>
      <TextField label="Cancellation reason (optional)" error={errors.reason?.message}>
        <textarea {...register('reason')} dir="auto" rows={4} className={inputClass(Boolean(errors.reason))} />
      </TextField>
      <SubmitButton
        isPending={cancelDebt.isPending}
        label={isPrepaid ? 'Cancel pre-paid purchase' : 'Cancel debt'}
        pendingLabel={isPrepaid ? 'Cancelling pre-paid purchase...' : 'Cancelling debt...'}
      />
        </>
      )}
    </form>
  );
};
