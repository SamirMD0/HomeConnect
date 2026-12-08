import { Currency, SupplierPaymentMethod, SupplierTransactionDirection, SupplierTransactionType } from '@prisma/client';
import { z } from 'zod';
import { compareBusinessDates, parseBusinessDate, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { userTextSchema } from '../../../validators/user-text';
import { optionalAdminReasonSchema } from '../../financial/corrections/corrections.validator';
import { resolveSupplierDirection } from '../domain/supplier-domain';
import { isPositiveMoney } from '../../financial/domain/money';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { chequeDetailsSchema } from '../../treasury/cheque-validation';

const emptyToNull = (value: unknown) => typeof value === 'string' && value.trim() === '' ? null : value;
const optionalText = (field: string, max: number) => z.preprocess(emptyToNull, userTextSchema({ field, max }).optional().nullable());
const amount = z.string().trim()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Amount must be a positive decimal string')
  .refine((value) => isPositiveMoney(value), 'Amount must be greater than zero');
/** Date a transaction actually happened on. Cannot be in the future. */
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD').superRefine((value, ctx) => {
  try { parseBusinessDate(value); if (compareBusinessDates(value, todayInBusinessTimezone()) > 0) ctx.addIssue({ code: 'custom', message: 'Future transaction dates are not allowed' }); }
  catch { ctx.addIssue({ code: 'custom', message: 'Invalid transaction date' }); }
});

/**
 * Date used as a ledger filter bound. Future dates are valid here: filtering
 * "up to the end of this month" is a normal request and must not be rejected.
 */
const filterDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD').superRefine((value, ctx) => {
  try { parseBusinessDate(value); }
  catch { ctx.addIssue({ code: 'custom', message: 'Invalid date' }); }
});
export const supplierDueDateSchema = z.preprocess(emptyToNull, filterDate.nullable().optional());
const values = {
  cheque: chequeDetailsSchema.optional(),
  treasuryBoxId: z.string().uuid().optional(),
  idempotencyKey: z.string().uuid().optional(),
  type: z.nativeEnum(SupplierTransactionType), direction: z.nativeEnum(SupplierTransactionDirection).optional(),
  amount, currency: z.nativeEnum(Currency).default(Currency.USD), paymentMethod: z.nativeEnum(SupplierPaymentMethod).nullable().optional(),
  transactionDate: date, dueDate: supplierDueDateSchema, description: userTextSchema({ field: 'Description', min: 3, max: 500 }),
  reference: optionalText('Reference', 200), notes: optionalText('Notes', 2000),
  supplierReceivingId: databaseUuidSchema().nullable().optional(),
};
const directionCheck = (v: { type?: SupplierTransactionType; direction?: SupplierTransactionDirection }, ctx: z.RefinementCtx) => {
  if (!v.type) return;
  try { resolveSupplierDirection(v.type, v.direction); } catch (error) { ctx.addIssue({ code: 'custom', path: ['direction'], message: error instanceof Error ? error.message : 'Invalid direction' }); }
};
const paymentCheck = (v: { type?: SupplierTransactionType; currency?: Currency; paymentMethod?: SupplierPaymentMethod | null; amount?: string }, ctx: z.RefinementCtx) => {
  if (v.paymentMethod && v.type !== SupplierTransactionType.SUPPLIER_PAYMENT) {
    ctx.addIssue({ code: 'custom', path: ['paymentMethod'], message: 'Payment method is only valid for supplier payments' });
  }
  if (v.paymentMethod === SupplierPaymentMethod.CASH_USD && v.currency !== Currency.USD) {
    ctx.addIssue({ code: 'custom', path: ['currency'], message: 'Cash USD payments must use USD' });
  }
  if (v.paymentMethod === SupplierPaymentMethod.CASH_LBP && v.currency !== Currency.LBP) {
    ctx.addIssue({ code: 'custom', path: ['currency'], message: 'Cash LBP payments must use LBP' });
  }
  if (v.currency === Currency.LBP && v.amount && !/^\d+$/.test(v.amount)) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: 'LBP payment amounts must be whole numbers' });
  }
};
export const createSupplierTransactionSchema = z.object(values).strict().superRefine((value, ctx) => {
  directionCheck(value, ctx);
  paymentCheck(value, ctx);
});
export const updateSupplierTransactionSchema = z.object({
  currency: z.nativeEnum(Currency).optional(), paymentMethod: z.nativeEnum(SupplierPaymentMethod).nullable().optional(),
  treasuryBoxId: z.string().uuid().optional(), reversalBoxId: z.string().uuid().optional(), expectedRevision: z.number().int().nonnegative().optional(),
  type: values.type.optional(), direction: values.direction, amount: values.amount.optional(), transactionDate: values.transactionDate.optional(),
  description: values.description.optional(), reference: values.reference, notes: values.notes, dueDate: values.dueDate,
  reason: optionalAdminReasonSchema('Reason'), accountPassword: z.string().optional(),
}).strict();
export const supplierTransactionActionSchema = z.object({ reason: optionalAdminReasonSchema('Reason'), accountPassword: z.string().optional(), treasuryBoxId: z.string().uuid().optional() }).strict();
export const supplierTransactionParamsSchema = z.object({ transactionId: z.string().uuid() });
export const supplierTransactionSupplierParamsSchema = z.object({ supplierId: z.string().uuid() });
export const supplierTransactionListQuerySchema = z.object({
  includeRemoved: z.enum(['true','false']).default('false').transform((v) => v === 'true'),
  page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().positive().max(100).default(25),
});
export const supplierLedgerQuerySchema = z.object({
  supplierId: z.string().uuid().optional(), type: z.nativeEnum(SupplierTransactionType).optional(),
  direction: z.nativeEnum(SupplierTransactionDirection).optional(), dateFrom: filterDate.optional(), dateTo: filterDate.optional(),
  search: z.string().trim().max(200).optional(), includeRemoved: z.enum(['true','false']).default('false').transform((v) => v === 'true'),
  page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().positive().max(100).default(25),
  sortBy: z.enum(['transactionDate','amount','supplier']).default('transactionDate'), sortOrder: z.enum(['asc','desc']).default('desc'),
});

type ParsedCreateSupplierTransactionInput = z.infer<typeof createSupplierTransactionSchema>;
export type CreateSupplierTransactionInput = Omit<ParsedCreateSupplierTransactionInput, 'currency'> & { currency?: Currency };
export type UpdateSupplierTransactionInput = z.infer<typeof updateSupplierTransactionSchema>;
export type SupplierTransactionActionInput = z.infer<typeof supplierTransactionActionSchema>;
export type SupplierTransactionListQueryInput = z.infer<typeof supplierTransactionListQuerySchema>;
export type SupplierLedgerQueryInput = z.infer<typeof supplierLedgerQuerySchema>;
