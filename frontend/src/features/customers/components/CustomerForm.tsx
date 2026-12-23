import React, { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, FormField, FormSection, Input, Textarea } from '../../../components/ui';
import { businessLabels, businessValidationMessages, englishLabel } from '../../../shared/labels/business-labels';

export const customerSchema = z.object({
  name: z.string().min(1, englishLabel(businessValidationMessages.customerNameRequired)).min(2, 'Name must be at least 2 characters').max(100, 'Name is too long'),
  phone: z.string().min(1, englishLabel(businessValidationMessages.phoneRequired)).min(5, 'Phone number is too short').max(20, 'Phone is too long'),
  address: z.string().max(255, 'Address is too long').optional(),
  notes: z.string().optional(),
  creditLimit: z.string().optional().refine((v) => !v || /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(v) && Number(v) <= 9999999999.99, 'Enter a non-negative USD limit'),
});

type CustomerFormData = z.infer<typeof customerSchema>;

interface CustomerFormProps {
  canManageCreditLimit?: boolean;
  initialData?: {
    name: string;
    phone: string;
    address?: string | null;
    notes?: string | null;
    creditLimit?: string | null;
  };
  onSubmit: (data: Omit<CustomerFormData, 'creditLimit'> & { creditLimit?: string | null }) => void;
  isSubmitting?: boolean;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const CustomerForm: React.FC<CustomerFormProps> = ({ initialData, onSubmit, isSubmitting, onCancel, canManageCreditLimit = false, onDirtyChange }) => {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<CustomerFormData>({
    resolver: zodResolver(customerSchema),
    defaultValues: {
      name: initialData?.name || '',
      phone: initialData?.phone || '',
      address: initialData?.address || '',
      notes: initialData?.notes || '',
      creditLimit: initialData?.creditLimit || '',
    },
  });

  useEffect(() => {
    if (initialData) {
      reset({
        name: initialData.name || '',
        phone: initialData.phone || '',
        address: initialData.address || '',
        notes: initialData.notes || '',
        creditLimit: initialData.creditLimit || '',
        // A refresh behind an open form updates untouched fields only.
      }, { keepDirtyValues: true });
    }
  }, [initialData, reset]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const save = handleSubmit(({ creditLimit, ...data }) =>
    onSubmit({ ...data, ...(canManageCreditLimit ? { creditLimit: creditLimit?.trim() || null } : {}) }));

  return (
    <form onSubmit={save} className="space-y-5">
      <FormSection title="Contact">
        <FormField label={`${englishLabel(businessLabels.customer.name)} *`} error={errors.name?.message}>
          {(field) => <Input {...field} {...register('name')} userText dir="auto" placeholder="e.g. Mohamad Ahmad" />}
        </FormField>
        <FormField label={`${englishLabel(businessLabels.customer.phone)} *`} error={errors.phone?.message}>
          {(field) => <Input {...field} {...register('phone')} inputMode="tel" placeholder="e.g. 70 123 456" />}
        </FormField>
        <FormField wide label={<>{englishLabel(businessLabels.customer.address)} <span className="font-normal text-slate-500">(Optional)</span></>} error={errors.address?.message}>
          {(field) => <Input {...field} {...register('address')} userText dir="auto" placeholder="e.g. Hamra Street, Beirut" />}
        </FormField>
        <FormField wide label={<>{englishLabel(businessLabels.common.notes)} <span className="font-normal text-slate-500">(Optional)</span></>} error={errors.notes?.message}>
          {(field) => <Textarea {...field} {...register('notes')} rows={3} dir="auto" className="user-text-input" placeholder="Any additional notes..." />}
        </FormField>
        {canManageCreditLimit && (
          <FormField label="Credit limit (USD)" hint="Blank means no limit. Zero means no new credit." error={errors.creditLimit?.message}>
            {(field) => <Input {...field} {...register('creditLimit')} inputMode="decimal" placeholder="No limit" />}
          </FormField>
        )}
      </FormSection>

      <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="secondary" onClick={onCancel} disabled={isSubmitting}>{englishLabel(businessLabels.common.cancel)}</Button>
        <Button type="submit" isLoading={isSubmitting}>{isSubmitting ? 'Saving...' : 'Save Customer'}</Button>
      </div>
    </form>
  );
};
