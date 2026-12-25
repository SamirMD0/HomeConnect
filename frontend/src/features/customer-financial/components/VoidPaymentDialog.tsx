import React, { useState } from 'react';
import { DestinationField } from '../../treasury/DestinationField';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useVoidPayment } from '../hooks/useFinancialMutations';
import { VoidPaymentFormValues, voidPaymentSchema } from '../schemas/financial-mutation.schemas';
import {
  FinancialCorrectionSourceScreen,
  RecentFinancialPayment,
} from '../types/customer-financial.types';
import { normalizeSaveError } from '../utils/financial-form-errors';
import { formatBusinessDate, formatMoney } from '../utils/financial-format';
import { paymentMethodLabels } from '../utils/financial-labels';
import { inputClass, SubmitButton, TextField } from './CreateDebtForm';
import { englishLabel } from '../../../shared/labels/business-labels';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';

interface VoidPaymentDialogProps {
  customerId: string;
  payment: Pick<
    RecentFinancialPayment,
    'id' | 'totalAmount' | 'paymentDate' | 'paymentMethod' | 'reference' | 'currency'
  >;
  sourceScreen: FinancialCorrectionSourceScreen;
  onSuccess: () => void;
}

export const VoidPaymentDialog: React.FC<VoidPaymentDialogProps> = ({
  customerId,
  payment,
  sourceScreen,
  onSuccess,
}) => {
  const once = useSingleSubmit();
  const voidPayment = useVoidPayment(customerId, payment.id);
  const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<VoidPaymentFormValues>({
    resolver: zodResolver(voidPaymentSchema),
    defaultValues: {
      reason: '',
    },
  });

  const onSubmit = async (values: VoidPaymentFormValues) => {
    setServerError(null);
    try {
      await voidPayment.mutateAsync({
        reason: values.reason.trim(),
        sourceScreen,
        ...(treasuryBoxId ? { treasuryBoxId } : {}),
      });
      onSuccess();
    } catch (error) {
      const normalized = normalizeSaveError(error);
      setServerError(normalized.message);
      if (normalized.fieldErrors.reason) {
        setError('reason', { message: normalized.fieldErrors.reason });
      }
    }
  };

  return (
    <form onSubmit={handleSubmit(once(onSubmit))} className="space-y-5">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">This will void the payment and remove its allocations from balances.</p>
        <p className="user-text mt-1" dir="auto">
          {formatMoney(payment.totalAmount, payment.currency)} · {formatBusinessDate(payment.paymentDate)} ·{' '}
          {englishLabel(paymentMethodLabels[payment.paymentMethod])}
          {payment.reference ? ` · ${payment.reference}` : ''}
        </p>
      </div>

      {serverError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          {serverError}
        </div>
      )}

      <p className="text-sm text-slate-600">Leave the choice blank to reverse from the original box. Choose another box if the money was handed over. / اترك الاختيار فارغاً للعكس من الصندوق الأصلي. اختر صندوقاً آخر إذا سُلّم المال.</p>
      <DestinationField method="CASH" direction="reversal" currency={payment.currency ?? 'USD'} value={treasuryBoxId} onChange={setTreasuryBoxId} />
      <TextField label="Void reason (optional)" error={errors.reason?.message}>
        <textarea
          {...register('reason')}
          dir="auto"
          rows={3}
          className={inputClass(Boolean(errors.reason))}
          placeholder="Optional — saved to the audit history"
        />
      </TextField>

      <SubmitButton
        isPending={voidPayment.isPending}
        label="Void payment"
        pendingLabel="Voiding payment..."
      />
    </form>
  );
};
