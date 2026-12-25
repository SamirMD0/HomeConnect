import { useAuth } from '../../../hooks/useAuth';
import { isFinancialAdmin } from '../utils/financial-auth';
import React, { useEffect, useRef, useState } from 'react';
import { ChequeFields, emptyChequeDetails } from '../../treasury/ChequesPage';
import { DestinationField } from '../../treasury/DestinationField';
import { useBusyLock } from '../../updates/UpdateBusyContext';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useRecordInstallmentPlanPayment } from '../hooks/useFinancialMutations';
import {
  InstallmentPlanPaymentFormValues,
  installmentPlanPaymentSchema,
} from '../schemas/financial-mutation.schemas';
import { InstallmentPlanStatus, InstallmentStatus } from '../types/customer-financial.types';
import { todayAsBusinessDate } from '../utils/business-date';
import { normalizeSaveError } from '../utils/financial-form-errors';
import { formatBusinessDate, formatMoney } from '../utils/financial-format';
import { createClientIdempotencyKey } from '../utils/idempotency-key';
import { canonicalMoneyInput } from '../utils/money-input';
import { inputClass, SubmitButton, TextField } from './CreateDebtForm';
import { FinancialStatusBadge } from './FinancialStatusBadge';
import { businessLabels, englishLabel } from '../../../shared/labels/business-labels';
import { paymentMethodLabels } from '../utils/financial-labels';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';

interface RecordPlanPaymentDialogProps {
  customerId: string;
  plan: PlanPaymentTarget;
  onSuccess: () => void;
}

export interface PlanPaymentTarget {
  id: string;
  currency?: 'USD' | 'LBP';
  description: string;
  totalAmount: string;
  totalPaid: string;
  remainingBalance: string;
  nextDueDate: string | null;
  status?: InstallmentPlanStatus;
  calculatedStatus?: InstallmentPlanStatus;
  scheduleSummary?: {
    nextInstallment: {
      remainingAmount: string;
      status: InstallmentStatus;
    } | null;
  };
}

export const RecordPlanPaymentDialog: React.FC<RecordPlanPaymentDialogProps> = ({
  customerId,
  plan,
  onSuccess,
}) => {
  const once = useSingleSubmit();
  const { user } = useAuth();
  const staffDate = !isFinancialAdmin(user?.role);
  const idempotencyKeyRef = useRef(createClientIdempotencyKey('plan-payment'));
  const recordPayment = useRecordInstallmentPlanPayment(customerId, plan.id);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors },
  } = useForm<InstallmentPlanPaymentFormValues>({
    resolver: zodResolver(installmentPlanPaymentSchema(plan.remainingBalance)),
    defaultValues: {
      amount: '',
      paymentDate: todayAsBusinessDate(),
      paymentMethod: 'CASH',
      reference: '',
      notes: '',
    },
  });
  const amount = watch('amount');
  const paymentMethod = watch('paymentMethod');
  const [cheque, setCheque] = useState(emptyChequeDetails);
  const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  useEffect(() => setTreasuryBoxId(undefined), [paymentMethod]);
  useBusyLock('payment-in-progress', true, 'Payment in progress');

  const onSubmit = async (values: InstallmentPlanPaymentFormValues) => {
    setServerError(null);
    try {
      const idempotencyKey = idempotencyKeyRef.current;
      const result = await recordPayment.mutateAsync({
        amount: canonicalMoneyInput(values.amount),
        paymentDate: staffDate ? todayAsBusinessDate() : values.paymentDate,
        paymentMethod: values.paymentMethod,
        reference: values.reference?.trim() || null,
        notes: values.notes?.trim() || null,
        idempotencyKey,
        ...(values.keepExtraAsAdvance ? { keepExtraAsAdvance: true } : {}),
        ...(values.paymentMethod === 'CHECK' ? { cheque } : {}),
        ...(treasuryBoxId ? { treasuryBoxId } : {}),
      });
      const receiptPayment = result.payments.find(
        (payment) => payment.idempotencyKey === idempotencyKey
      );
      idempotencyKeyRef.current = createClientIdempotencyKey('plan-payment');
      onSuccess();
      if (receiptPayment)
        window.open(`#/payments/${receiptPayment.id}/receipt`, '_blank', 'noopener,noreferrer');
    } catch (error) {
      const normalized = normalizeSaveError(error);
      setServerError(normalized.message);
      applyPlanPaymentFieldErrors(normalized.fieldErrors, setError);
    }
  };

  return (
    <form onSubmit={handleSubmit(once(onSubmit))} className="space-y-5">
      <PlanPaymentContext plan={plan} />
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        Payments are applied to the oldest unpaid installment first.
      </div>
      {serverError && (
        <div
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          role="alert"
        >
          {serverError}
        </div>
      )}
      {plan.currency === 'LBP' && (
        <p className="text-sm text-slate-600">
          This plan is in pounds. Enter the dollars you receive; they are converted at today's rate. / هذا المبلغ بالليرة. أدخل الدولارات المستلمة وتحوَّل بسعر اليوم.
        </p>
      )}
      <TextField
        label={plan.currency === 'LBP' ? `${englishLabel(businessLabels.financial.amount)} (USD)` : englishLabel(businessLabels.financial.amount)}
        error={errors.amount?.message}
      >
        <input
          {...register('amount')}
          inputMode="decimal"
          onBlur={() => setValue('amount', canonicalMoneyInput(amount), { shouldValidate: true })}
          className={inputClass(Boolean(errors.amount))}
          placeholder="150.00"
        />
      </TextField>
      <TextField
        label={englishLabel(businessLabels.financial.paymentDate)}
        error={errors.paymentDate?.message}
      >
        <input
          {...register('paymentDate')}
          type="date"
          readOnly={staffDate}
          aria-describedby={staffDate ? 'staff-payment-date-help' : undefined}
          className={inputClass(Boolean(errors.paymentDate))}
        />
      </TextField>
      {staffDate && (
        <p id="staff-payment-date-help" className="text-sm text-slate-600">
          Staff payments use today in the business timezone / دفعات الموظفين بتاريخ اليوم حسب توقيت
          المحل
        </p>
      )}
      <TextField
        label={englishLabel(businessLabels.financial.paymentMethod)}
        error={errors.paymentMethod?.message}
      >
        <select
          {...register('paymentMethod')}
          className={inputClass(Boolean(errors.paymentMethod))}
        >
          {Object.entries(paymentMethodLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </TextField>
      {paymentMethod === 'CHECK' ? (
        <ChequeFields value={cheque} onChange={setCheque} />
      ) : (
        <DestinationField
          method={paymentMethod}
          value={treasuryBoxId}
          onChange={setTreasuryBoxId}
        />
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" {...register('keepExtraAsAdvance')} className="h-4 w-4" />
        Keep extra as advance / الاحتفاظ بالزيادة كدفعة مسبقة
      </label>
      <TextField
        label={englishLabel(businessLabels.financial.reference)}
        error={errors.reference?.message}
      >
        <input
          {...register('reference')}
          dir="auto"
          className={inputClass(Boolean(errors.reference))}
          placeholder="Optional"
        />
      </TextField>
      <TextField label={englishLabel(businessLabels.common.notes)} error={errors.notes?.message}>
        <textarea
          {...register('notes')}
          dir="auto"
          rows={3}
          className={inputClass(Boolean(errors.notes))}
          placeholder="Optional"
        />
      </TextField>
      <SubmitButton
        isPending={recordPayment.isPending}
        label={englishLabel(businessLabels.financial.recordPayment)}
        pendingLabel="Recording payment..."
      />
    </form>
  );
};

const PlanPaymentContext: React.FC<{ plan: PlanPaymentTarget }> = ({ plan }) => (
  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <p className="user-text font-semibold text-slate-900" dir="auto">
        {plan.description}
      </p>
      <FinancialStatusBadge type="plan" status={plan.calculatedStatus ?? plan.status ?? 'ACTIVE'} />
    </div>
    <dl className="grid grid-cols-2 gap-3 text-slate-600 sm:grid-cols-4">
      <ContextTerm
        label={englishLabel(businessLabels.financial.total)}
        value={formatMoney(plan.totalAmount, plan.currency)}
      />
      <ContextTerm
        label={englishLabel(businessLabels.financial.paid)}
        value={formatMoney(plan.totalPaid, plan.currency)}
      />
      <ContextTerm
        label={englishLabel(businessLabels.financial.remaining)}
        value={formatMoney(plan.remainingBalance, plan.currency)}
      />
      <ContextTerm label="Next Due" value={formatBusinessDate(plan.nextDueDate)} />
      <ContextTerm
        label="Next Amount"
        value={
          plan.scheduleSummary?.nextInstallment
            ? formatMoney(plan.scheduleSummary.nextInstallment.remainingAmount, plan.currency)
            : formatMoney('0.00', plan.currency)
        }
      />
    </dl>
  </div>
);

const ContextTerm: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="mt-1 font-semibold text-slate-900">{value}</dd>
  </div>
);

function applyPlanPaymentFieldErrors(
  fieldErrors: Record<string, string>,
  setError: ReturnType<typeof useForm<InstallmentPlanPaymentFormValues>>['setError']
) {
  for (const [field, message] of Object.entries(fieldErrors)) {
    if (
      field === 'amount' ||
      field === 'paymentDate' ||
      field === 'paymentMethod' ||
      field === 'reference' ||
      field === 'notes'
    ) {
      setError(field, { message });
    }
  }
}
