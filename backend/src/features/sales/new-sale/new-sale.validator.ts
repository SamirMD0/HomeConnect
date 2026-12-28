import { Currency, DeliveryTaxTreatment, SalesChannel } from '@prisma/client';
import { z } from 'zod';
import { chequeDetailsSchema } from '../../treasury/cheque-validation';
import { userTextSchema } from '../../../validators/user-text';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { creditLimitOverrideFields } from '../../financial/credit-limits/credit-limit.validator';
import { optionalNote } from '../../../lib/automatic-notes';

const uuid = databaseUuidSchema();
const dateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format');
const moneySchema = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Money must be a non-negative decimal string with up to 2 decimal places');
const positiveMoney = moneySchema.refine((value) => !/^0(?:\.0{1,2})?$/.test(value), 'Amount must be greater than zero');
const optionalText = (field: string, max: number) => userTextSchema({ field, max }).optional().nullable();
const isZero = (value: string | null | undefined) => !value || /^0(?:\.0{1,2})?$/.test(value);

/**
 * Where a line takes its stock from (owner, 2026-12-16):
 * - HERE: the selling branch, deducted now.
 * - FROM_BRANCH: sold straight from another branch.
 * - TRANSFER: a transfer request to the selling branch first (M4).
 * - WAITING: nothing anywhere, the customer waits for the supplier (M9).
 */
export const NEW_SALE_STOCK_SOURCES = ['HERE', 'FROM_BRANCH', 'TRANSFER', 'WAITING'] as const;
export const NEW_SALE_PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'CHECK'] as const;

const lineSchema = z.object({
  productId: uuid.optional().nullable(),
  manualProductName: userTextSchema({ field: 'Manual product name', min: 2, max: 200 }).optional().nullable(),
  manualProductModel: optionalText('Manual product model', 120),
  quantity: z.coerce.number().int().min(1).max(999),
  unitPrice: positiveMoney,
  discountAmount: moneySchema.optional().nullable(),
  notes: optionalText('Item notes', 1000),
  stockSource: z.enum(NEW_SALE_STOCK_SOURCES).default('HERE'),
  stockBranchId: uuid.optional().nullable(),
  /** The warehouse of the branch the stock leaves (HERE or FROM_BRANCH); absent is the shop floor. */
  warehouseId: uuid.optional().nullable(),
}).strict().superRefine((line, context) => {
  if (Boolean(line.productId) === Boolean(line.manualProductName)) {
    context.addIssue({ code: 'custom', path: ['productId'], message: 'Choose one existing product or enter a manual product name' });
  }
  const elsewhere = line.stockSource === 'FROM_BRANCH' || line.stockSource === 'TRANSFER';
  if (elsewhere && !line.stockBranchId) context.addIssue({ code: 'custom', path: ['stockBranchId'], message: 'Choose the branch the stock comes from' });
  if (!elsewhere && line.stockBranchId) context.addIssue({ code: 'custom', path: ['stockBranchId'], message: 'Only stock from another branch names a branch' });
  if (line.warehouseId && (!line.productId || (line.stockSource !== 'HERE' && line.stockSource !== 'FROM_BRANCH'))) context.addIssue({ code: 'custom', path: ['warehouseId'], message: 'A warehouse is named only for stock that leaves now' });
  if (!line.productId && line.stockSource !== 'HERE') context.addIssue({ code: 'custom', path: ['stockSource'], message: 'A manual line has no stock' });
});

const paymentSchema = z.object({
  method: z.enum(NEW_SALE_PAYMENT_METHODS),
  currency: z.nativeEnum(Currency),
  amount: positiveMoney,
  /** Always sent by the page; the PC re-checks it against the funds-box rules. */
  boxId: z.string().trim().min(1).max(200).optional().nullable(),
  reference: optionalText('Payment reference', 120),
  cheque: chequeDetailsSchema.optional(),
}).strict().superRefine((payment, context) => {
  if (payment.currency === Currency.LBP && !Number.isInteger(Number(payment.amount))) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'LBP amounts must be whole numbers' });
  }
  if (payment.method === 'CHECK' && !payment.cheque) context.addIssue({ code: 'custom', path: ['cheque'], message: 'Enter the cheque details' });
  if (payment.method !== 'CHECK' && payment.cheque) context.addIssue({ code: 'custom', path: ['cheque'], message: 'Only a cheque payment has cheque details' });
});

/** A held deposit used on this sale; the amount is in the sale currency. */
const depositSchema = z.object({ advanceId: uuid, amount: positiveMoney }).strict();

export const newSaleSchema = z.object({
  ...creditLimitOverrideFields,
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  /** QUICK: walk-in, paid in full, leaves now. INVOICE: named customer, may be partly paid or a debt ("bill"). */
  mode: z.enum(['QUICK', 'INVOICE']),
  currency: z.nativeEnum(Currency).default(Currency.USD),
  exchangeRate: z.string().trim().regex(/^[0-9]+(?:\.[0-9]{1,6})?$/).optional(),
  /** The USD to LBP rate the screen converted split payments with; the PC takes it only if it was in force that day. Any seller. */
  paymentRate: z.string().trim().regex(/^[1-9][0-9]*(?:\.[0-9]{1,6})?$/).optional(),
  overrideReason: optionalNote(userTextSchema({ field: 'Reason', max: 1000 })),
  confirmBelowMinimumPrice: z.boolean().optional(),
  confirmCustomRate: z.boolean().optional(),
  customerId: uuid.optional().nullable(),
  salesChannel: z.nativeEnum(SalesChannel).default(SalesChannel.SHOP_DIRECT),
  orderDate: dateSchema,
  deliveryDate: dateSchema.optional().nullable(),
  deliveryFee: moneySchema.optional().nullable(),
  deliveryTaxTreatment: z.nativeEnum(DeliveryTaxTreatment).default(DeliveryTaxTreatment.STANDARD),
  deliveryAddressSnapshot: optionalText('Delivery address', 1000),
  deliveryNotes: optionalText('Delivery notes', 1000),
  debtDueDate: dateSchema.optional().nullable(),
  notes: optionalText('Notes', 1000),
  items: z.array(lineSchema).min(1).max(50),
  payments: z.array(paymentSchema).max(10).default([]),
  deposits: z.array(depositSchema).max(10).default([]),
}).strict().superRefine((sale, context) => {
  if (sale.currency === Currency.LBP && [sale.deliveryFee, ...sale.items.flatMap((item) => [item.unitPrice, item.discountAmount]), ...sale.deposits.map((deposit) => deposit.amount)].some((value) => value && !Number.isInteger(Number(value)))) {
    context.addIssue({ code: 'custom', path: ['currency'], message: 'LBP amounts must be whole numbers' });
  }
  if (sale.deposits.length && !sale.customerId) context.addIssue({ code: 'custom', path: ['customerId'], message: 'A deposit belongs to a customer: choose the customer' });
  if (new Set(sale.deposits.map((deposit) => deposit.advanceId)).size !== sale.deposits.length) {
    context.addIssue({ code: 'custom', path: ['deposits'], message: 'Use each deposit once' });
  }
  if (sale.mode === 'QUICK') {
    if (sale.salesChannel !== SalesChannel.SHOP_DIRECT || sale.deliveryDate || !isZero(sale.deliveryFee)) {
      context.addIssue({ code: 'custom', path: ['mode'], message: 'A quick sale leaves the shop now: no delivery' });
    }
    if (!sale.payments.length && !sale.deposits.length) context.addIssue({ code: 'custom', path: ['payments'], message: 'A quick sale is paid now' });
    if (sale.debtDueDate) context.addIssue({ code: 'custom', path: ['debtDueDate'], message: 'A quick sale has no debt' });
    sale.items.forEach((item, index) => {
      if (item.stockSource === 'TRANSFER' || item.stockSource === 'WAITING') {
        context.addIssue({ code: 'custom', path: ['items', index, 'stockSource'], message: 'A quick sale leaves now; make an invoice for stock that is not here yet' });
      }
    });
  }
  if (sale.mode === 'INVOICE' && !sale.customerId) context.addIssue({ code: 'custom', path: ['customerId'], message: 'An invoice needs a customer' });
  if (sale.salesChannel === SalesChannel.SHOP_DIRECT && (sale.deliveryDate || !isZero(sale.deliveryFee))) {
    context.addIssue({ code: 'custom', path: ['deliveryDate'], message: 'Shop-direct sales cannot contain delivery date or fee' });
  }
});

export const newSaleBoxesQuerySchema = z.object({
  currency: z.nativeEnum(Currency),
  method: z.enum(NEW_SALE_PAYMENT_METHODS),
});

export const newSaleStockQuerySchema = z.object({
  productIds: z.string().trim().min(1).max(50 * 40).transform((value, context) => {
    const ids = [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))];
    if (!ids.length || ids.length > 50 || ids.some((id) => !uuid.safeParse(id).success)) {
      context.addIssue({ code: 'custom', message: 'Give 1 to 50 product ids' });
      return z.NEVER;
    }
    return ids;
  }),
});

export type NewSaleInput = z.infer<typeof newSaleSchema>;
export type NewSaleLine = NewSaleInput['items'][number];
export type NewSalePayment = NewSaleInput['payments'][number];
