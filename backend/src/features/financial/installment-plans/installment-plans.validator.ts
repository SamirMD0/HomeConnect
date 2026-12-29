import {
  Currency,
  FinancialCorrectionSourceScreen,
  InstallmentPlanFrequency,
  InstallmentPlanStatus,
  PaymentMethod,
} from '@prisma/client';
import { z } from 'zod';
import { chequeDetailsSchema } from '../../treasury/cheque-validation';
import { userTextSchema } from '../../../validators/user-text';
import { optionalAdminReasonSchema } from '../corrections/corrections.validator';
import { optionalNote } from '../../../lib/automatic-notes';

const uuidSchema = z.string().uuid('Invalid ID');
const moneyStringSchema = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Amount must be a decimal string with up to 2 decimal places')
  .refine((value) => !/^0(?:\.0{1,2})?$/.test(value), 'Amount must be greater than zero');
const businessDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format');

export const customerInstallmentPlanParamsSchema = z.object({
  customerId: uuidSchema,
});

export const installmentPlanParamsSchema = z.object({
  planId: uuidSchema,
});

export const createInstallmentPlanSchema = z
  .object({
    totalAmount: moneyStringSchema,
    currency: z.nativeEnum(Currency).default(Currency.USD),
    description: userTextSchema({ field: 'Description', min: 1, max: 200 }),
    startDate: businessDateSchema,
    installmentCount: z.coerce.number().int().positive().max(120, 'Installment count is too large'),
    frequency: z.nativeEnum(InstallmentPlanFrequency).default(InstallmentPlanFrequency.MONTHLY),
    notes: userTextSchema({ field: 'Notes', max: 1000 }).optional().nullable(),
    schedule: z
      .array(
        z
          .object({
            amountDue: moneyStringSchema,
          })
          .strict()
      )
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.currency === Currency.LBP) {
      rejectFractionalLbp(value.totalAmount, ['totalAmount'], context);
      value.schedule?.forEach((row, index) => rejectFractionalLbp(row.amountDue, ['schedule', index, 'amountDue'], context));
    }
    if (value.schedule && value.schedule.length !== value.installmentCount) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['schedule'],
        message: 'Manual schedule must have one amount for each installment',
      });
    }
  });

export const listCustomerInstallmentPlansQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(10),
  status: z.nativeEnum(InstallmentPlanStatus).optional(),
  includeCancelled: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')
    .default(false),
  sortOrder: z.enum(['asc', 'desc']).optional().default('asc'),
});

export const createInstallmentPlanPaymentSchema = z
  .object({
    keepExtraAsAdvance: z.boolean().optional(),
    cheque: chequeDetailsSchema.optional(),
    treasuryBoxId: z.string().uuid().optional(),
    amount: moneyStringSchema,
    currency: z.nativeEnum(Currency).default(Currency.USD),
    paymentDate: businessDateSchema,
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    reference: userTextSchema({ field: 'Reference', max: 100 }).optional().nullable(),
    notes: userTextSchema({ field: 'Notes', max: 1000 }).optional().nullable(),
    idempotencyKey: z.string().trim().max(128, 'Idempotency key is too long').optional().nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.currency === Currency.LBP) rejectFractionalLbp(value.amount, ['amount'], context);
  });

export const cancelInstallmentPlanSchema = z
  .object({
    reason: optionalAdminReasonSchema('Cancellation reason'),
    accountPassword: z.string().optional(),
  })
  .strict();

export const updateInstallmentPlanSchema = z
  .object({
    totalAmount: moneyStringSchema.optional(),
    description: userTextSchema({ field: 'Description', min: 1, max: 200 }),
    startDate: businessDateSchema.optional(),
    installmentCount: z.coerce.number().int().positive().max(120, 'Installment count is too large').optional(),
    notes: userTextSchema({ field: 'Notes', max: 1000 }).optional().nullable(),
    cancelReason: optionalNote(userTextSchema({ field: 'Cancellation reason', max: 1000 })),
    schedule: z
      .array(
        z
          .object({
            amountDue: moneyStringSchema,
          })
          .strict()
      )
      .optional(),
    reason: optionalAdminReasonSchema('Correction reason'),
    sourceScreen: z.nativeEnum(FinancialCorrectionSourceScreen).default(FinancialCorrectionSourceScreen.API),
    accountPassword: z.string().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.schedule && value.installmentCount && value.schedule.length !== value.installmentCount) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['schedule'],
        message: 'Manual schedule must have one amount for each installment',
      });
    }
  });

export type CustomerInstallmentPlanParamsInput = z.infer<typeof customerInstallmentPlanParamsSchema>;
export type InstallmentPlanParamsInput = z.infer<typeof installmentPlanParamsSchema>;
export type CreateInstallmentPlanInput = Omit<z.infer<typeof createInstallmentPlanSchema>, 'currency'> & {
  currency?: Currency;
};
export type ListCustomerInstallmentPlansQueryInput = z.infer<typeof listCustomerInstallmentPlansQuerySchema>;
export type CreateInstallmentPlanPaymentInput = Omit<z.infer<typeof createInstallmentPlanPaymentSchema>, 'currency'> & {
  currency?: Currency;
};
export type CancelInstallmentPlanInput = z.infer<typeof cancelInstallmentPlanSchema>;
export type UpdateInstallmentPlanInput = z.infer<typeof updateInstallmentPlanSchema>;

function rejectFractionalLbp(value: string, path: Array<string | number>, context: z.RefinementCtx) {
  if (!/^\d+(?:\.0{1,2})?$/.test(value)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path, message: 'LBP amount must be a whole number' });
  }
}
