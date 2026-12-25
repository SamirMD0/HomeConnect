import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useUpdateDebt } from '../hooks/useFinancialMutations';
import { UpdateDebtFormValues, updateDebtSchema } from '../schemas/financial-mutation.schemas';
import { DebtDetail, DebtSummaryItem } from '../types/customer-financial.types';
import { normalizeSaveError } from '../utils/financial-form-errors';
import { formatMoney } from '../utils/financial-format';
import { inputClass, SubmitButton, TextField } from './CreateDebtForm';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';

interface EditDebtDialogProps {
  customerId: string;
  debt: DebtDetail | DebtSummaryItem;
  onSuccess: () => void;
}

export const EditDebtDialog: React.FC<EditDebtDialogProps> = ({
  customerId,
  debt,
  onSuccess,
}) => {
  const once = useSingleSubmit();
  const updateDebt = useUpdateDebt(customerId, debt.id);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<UpdateDebtFormValues>({
    // The server refuses an amount under what was already paid; say so before sending it.
    resolver: zodResolver(updateDebtSchema.refine((values) => !(Number(values.originalAmount) < Number(debt.totalPaid)), {
      path: ['originalAmount'],
      message: `Cannot be lower than the amount already paid (${formatMoney(debt.totalPaid, debt.currency)}) / لا يمكن أن يكون أقل من المبلغ المدفوع`,
    })),
    defaultValues: {
      originalAmount: debt.originalAmount,
      description: debt.description,
      dueDate: debt.dueDate,
      notes: debt.notes ?? '',
    },
  });

  const onSubmit = async (values: UpdateDebtFormValues) => {
    setServerError(null);
    try {
      await updateDebt.mutateAsync({
        originalAmount: values.originalAmount.trim(),
        description: values.description.trim(),
        dueDate: values.dueDate,
        notes: values.notes?.trim() || null,
        sourceScreen: 'CUSTOMER_PROFILE',
      });
      onSuccess();
    } catch (error) {
      const normalized = normalizeSaveError(error);
      setServerError(normalized.message);
      if (normalized.fieldErrors.description) {
        setError('description', { message: normalized.fieldErrors.description });
      }
      if (normalized.fieldErrors.originalAmount) {
        setError('originalAmount', { message: normalized.fieldErrors.originalAmount });
      }
      if (normalized.fieldErrors.dueDate) {
        setError('dueDate', { message: normalized.fieldErrors.dueDate });
      }
      if (normalized.fieldErrors.notes) {
        setError('notes', { message: normalized.fieldErrors.notes });
      }
    }
  };

  return (
    <form onSubmit={handleSubmit(once(onSubmit))} className="space-y-5">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        <p className="user-text font-semibold text-slate-900" dir="auto">{debt.description}</p>
        <p className="mt-1">
          Original {formatMoney(debt.originalAmount, debt.currency)} · Paid {formatMoney(debt.totalPaid, debt.currency)} · Remaining{' '}
          {formatMoney(debt.remainingBalance, debt.currency)}
        </p>
      </div>

      {serverError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          {serverError}
        </div>
      )}

      <TextField label="Corrected amount" error={errors.originalAmount?.message}>
        <input
          {...register('originalAmount')}
          inputMode="decimal"
          className={inputClass(Boolean(errors.originalAmount))}
        />
      </TextField>

      <TextField label="Description" error={errors.description?.message}>
        <input
          {...register('description')}
          dir="auto"
          className={inputClass(Boolean(errors.description))}
        />
      </TextField>

      <TextField label="Due date" error={errors.dueDate?.message}>
        <input
          {...register('dueDate')}
          type="date"
          className={inputClass(Boolean(errors.dueDate))}
        />
      </TextField>

      <TextField label="Notes" error={errors.notes?.message}>
        <textarea
          {...register('notes')}
          dir="auto"
          rows={3}
          className={inputClass(Boolean(errors.notes))}
          placeholder="Optional"
        />
      </TextField>


      <SubmitButton
        isPending={updateDebt.isPending}
        label="Save changes"
        pendingLabel="Saving changes..."
      />
    </form>
  );
};
