import {
  Currency,
  DeliveryTaxTreatment,
  InstallmentPlanFrequency,
  SalesChannel,
  SalesOrderFulfillmentStatus,
  SalesOrderPaymentStatus,
  SalesOrderSettlement,
  SalesReturnRefundMethod,
  SalesReturnStockDisposition,
} from '@prisma/client';
import { z } from 'zod';
import { ignoredAccountPassword } from '../../../validators/ignored-account-password';
import { userTextSchema } from '../../../validators/user-text';
import { databaseUuidSchema } from '../../../validators/database-uuid';

import { creditLimitOverrideFields } from '../../financial/credit-limits/credit-limit.validator';
import { AUTO_NOTE, noteOr, noteSchema, nullableNote, optionalNote } from '../../../lib/automatic-notes';

const uuidSchema = databaseUuidSchema();
const dateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format');
const moneySchema = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Money must be a non-negative decimal string with up to 2 decimal places');
const positiveMoneySchema = moneySchema.refine((value) => !/^0(?:\.0{1,2})?$/.test(value), 'Amount must be greater than zero');
const optionalText = (field: string, max: number) => userTextSchema({ field, max }).optional().nullable();
const typedReason = userTextSchema({ field: 'Reason', max: 1000 });
const reasonSchema = optionalNote(typedReason);
const inventoryActionIds = (field: string) => z.array(uuidSchema).min(1).max(50).superRefine((ids, context) => {
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', message: `${field} must not contain duplicates` });
  }
});

const itemSchema = z.object({
  productId: uuidSchema.optional().nullable(),
  manualProductName: userTextSchema({ field: 'Manual product name', min: 2, max: 200 }).optional().nullable(),
  manualProductModel: optionalText('Manual product model', 120),
  quantity: z.coerce.number().int().min(1).max(999),
  unitPrice: positiveMoneySchema,
  discountAmount: moneySchema.optional().nullable(),
  taxProfileId: uuidSchema.optional().nullable(),
  priceIncludesVat: z.boolean().optional(),
  notes: optionalText('Item notes', 1000),
}).superRefine(validateItemIdentity);

function validateItemIdentity(value: { productId?: string | null; manualProductName?: string | null }, context: z.RefinementCtx) {
  if (Boolean(value.productId) === Boolean(value.manualProductName)) {
    context.addIssue({ code: 'custom', path: ['productId'], message: 'Choose one existing product or enter a manual product name' });
  }
}

const createOrderObject = z.object({
  ...creditLimitOverrideFields,
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  currency: z.nativeEnum(Currency).optional(),
  exchangeRate: z.string().trim().regex(/^[0-9]+(?:\.[0-9]{1,6})?$/).optional(),
  /** Admin only: why a custom exchange rate or a below-minimum price is used. */
  overrideReason: reasonSchema,
  /** Admin only: the explicit choice to sell below the minimum price or at a custom rate. */
  confirmBelowMinimumPrice: z.boolean().optional(),
  confirmCustomRate: z.boolean().optional(),
  customerId: uuidSchema.optional().nullable(),
  salesChannel: z.nativeEnum(SalesChannel),
  orderDate: dateSchema,
  deliveryDate: dateSchema.optional().nullable(),
  fulfillmentStatus: z.enum([
    SalesOrderFulfillmentStatus.DRAFT,
    SalesOrderFulfillmentStatus.CONFIRMED,
    SalesOrderFulfillmentStatus.DELIVERED,
  ]).default(SalesOrderFulfillmentStatus.CONFIRMED),
  deliveryFee: moneySchema.optional().nullable(),
  deliveryTaxTreatment: z.nativeEnum(DeliveryTaxTreatment).default(DeliveryTaxTreatment.STANDARD),
  deliveryTaxProfileId: uuidSchema.optional().nullable(),
  paidAmount: moneySchema.default('0.00'),
  debtDueDate: dateSchema.optional().nullable(),
  deliveryAddressSnapshot: optionalText('Delivery address', 1000),
  deliveryNotes: optionalText('Delivery notes', 1000),
  notes: optionalText('Notes', 1000),
  items: z.array(itemSchema).min(1).max(50),
});

export const createSalesOrderSchema = createOrderObject.superRefine((value, context) => {
  if (Number(value.paidAmount) > 0 && !value.idempotencyKey) {
    context.addIssue({ code: 'custom', path: ['idempotencyKey'], message: 'An idempotency key is required for a cash receipt' });
  }
  if (value.currency === Currency.LBP && [value.paidAmount, value.deliveryFee, ...value.items.flatMap((i) => [i.unitPrice, i.discountAmount])].some((v) => v && !Number.isInteger(Number(v)))) {
    context.addIssue({ code: 'custom', path: ['currency'], message: 'LBP amounts must be whole numbers' });
  }
  if (value.salesChannel === SalesChannel.SHOP_DIRECT && (value.deliveryDate || value.deliveryFee)) {
    context.addIssue({ code: 'custom', path: ['deliveryDate'], message: 'Shop-direct orders cannot contain delivery date or fee' });
  }
  if (value.fulfillmentStatus === SalesOrderFulfillmentStatus.DELIVERED && value.salesChannel !== SalesChannel.SHOP_DIRECT) {
    context.addIssue({ code: 'custom', path: ['fulfillmentStatus'], message: 'Only shop-direct orders may be created as delivered' });
  }
  if (value.deliveryTaxTreatment === DeliveryTaxTreatment.EXEMPT && value.deliveryTaxProfileId) {
    context.addIssue({ code: 'custom', path: ['deliveryTaxProfileId'], message: 'Exempt delivery cannot use a tax profile' });
  }
});

export const updateSalesOrderSchema = z.object({
  ...creditLimitOverrideFields,
  customerId: uuidSchema.optional().nullable(),
  salesChannel: z.nativeEnum(SalesChannel).optional(),
  orderDate: dateSchema.optional(),
  deliveryDate: dateSchema.optional().nullable(),
  deliveryFee: moneySchema.optional().nullable(),
  deliveryTaxTreatment: z.nativeEnum(DeliveryTaxTreatment).optional(),
  deliveryTaxProfileId: uuidSchema.optional().nullable(),
  debtDueDate: dateSchema.optional().nullable(),
  deliveryAddressSnapshot: optionalText('Delivery address', 1000),
  deliveryNotes: optionalText('Delivery notes', 1000),
  notes: optionalText('Notes', 1000),
  reason: reasonSchema,
  accountPassword: ignoredAccountPassword,
}).superRefine((value, context) => {
  if (value.deliveryTaxTreatment === DeliveryTaxTreatment.EXEMPT && value.deliveryTaxProfileId) {
    context.addIssue({ code: 'custom', path: ['deliveryTaxProfileId'], message: 'Exempt delivery cannot use a tax profile' });
  }
});

export const addSalesOrderItemSchema = itemSchema.and(z.object({
  ...creditLimitOverrideFields,
  debtDueDate: dateSchema.optional().nullable(),
  reason: reasonSchema,
  confirmBelowMinimumPrice: z.boolean().optional(),
  accountPassword: ignoredAccountPassword,
}));

export const updateSalesOrderItemSchema = z.object({
  ...creditLimitOverrideFields,
  productId: uuidSchema.optional().nullable(),
  manualProductName: userTextSchema({ field: 'Manual product name', min: 2, max: 200 }).optional().nullable(),
  manualProductModel: optionalText('Manual product model', 120),
  quantity: z.coerce.number().int().min(1).max(999).optional(),
  unitPrice: positiveMoneySchema.optional(),
  discountAmount: moneySchema.optional().nullable(),
  taxProfileId: uuidSchema.optional().nullable(),
  priceIncludesVat: z.boolean().optional(),
  debtDueDate: dateSchema.optional().nullable(),
  notes: optionalText('Item notes', 1000),
  reason: reasonSchema,
  confirmBelowMinimumPrice: z.boolean().optional(),
  accountPassword: ignoredAccountPassword,
});

export const salesOrderActionSchema = z.object({
  reason: noteSchema(AUTO_NOTE.orderLinkRemoved, typedReason),
  accountPassword: ignoredAccountPassword,
});

/**
 * What the admin chose to do with the debt or installment plan linked to the
 * order. Cancelling it with the order is the only choice the backend accepts;
 * if money was received the cancel is refused and a sales return is required.
 */
export const CANCEL_LINKED_FINANCIAL_ACTIONS = ['CANCEL_WITH_ORDER'] as const;

export const cancelSalesOrderSchema = z.object({
  linkedFinancialAction: z.enum(CANCEL_LINKED_FINANCIAL_ACTIONS).optional(),
});

export const returnSalesOrderSchema = z.object({
  treasuryBoxId: uuidSchema.optional(),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  items: z.array(z.object({
    salesOrderItemId: uuidSchema,
    quantity: z.coerce.number().int().min(1).max(999),
    stockDisposition: z.nativeEnum(SalesReturnStockDisposition),
    conditionNote: optionalText('Condition note', 1000),
    /** The warehouse a sellable unit is put into; absent is the shop floor. */
    warehouseId: uuidSchema.optional().nullable(),
  }).strict()).min(1).max(50),
  returnDeliveryFee: z.boolean().default(false),
  refundMethod: z.nativeEnum(SalesReturnRefundMethod),
  reason: noteSchema(AUTO_NOTE.goodsReturned, typedReason),
  overrideReturnWindow: z.boolean().default(false),
  windowOverrideReason: nullableNote(userTextSchema({ field: 'Return-window override reason', max: 1000 })),
  /** Staff confirm a return with their own password; the service enforces it. */
  accountPassword: z.string().optional(),
}).strict().superRefine((value, context) => {
  const ids = value.items.map((item) => item.salesOrderItemId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', path: ['items'], message: 'Return items must not contain duplicates' });
  }
  if (!value.overrideReturnWindow && value.windowOverrideReason) {
    context.addIssue({ code: 'custom', path: ['windowOverrideReason'], message: 'Override reason is only allowed with an override' });
  }
}).transform((value) => value.overrideReturnWindow
  ? { ...value, windowOverrideReason: noteOr(value.windowOverrideReason, AUTO_NOTE.lateReturn) }
  : value);

export const salesOrderItemActionSchema = z.object({
  ...creditLimitOverrideFields,
  debtDueDate: dateSchema.optional().nullable(),
  reason: reasonSchema,
  accountPassword: ignoredAccountPassword,
});

export const deductSalesOrderStockSchema = z.object({
  itemIds: inventoryActionIds('Item IDs'),
  note: userTextSchema({ field: 'Note', max: 2000 }).optional().nullable(),
  /** Lines taken from a warehouse; a line left out comes off the shop floor. */
  places: z.array(z.object({ itemId: uuidSchema, warehouseId: uuidSchema }).strict()).max(50).optional(),
}).strict();

export const restoreSalesOrderStockSchema = z.object({
  fulfillmentIds: inventoryActionIds('Fulfillment IDs'),
  reason: noteSchema(AUTO_NOTE.orderStockReturned, userTextSchema({ field: 'Reason', max: 1000 })),
  note: userTextSchema({ field: 'Note', max: 2000 }).optional().nullable(),
}).strict();

export const changeSalesOrderStatusSchema = z.object({
  status: z.nativeEnum(SalesOrderFulfillmentStatus),
  reason: reasonSchema,
  accountPassword: ignoredAccountPassword,
});

export const restoreSalesOrderSchema = salesOrderActionSchema.extend({
  reason: noteSchema(AUTO_NOTE.orderRestored, typedReason),
  status: z.enum([
    SalesOrderFulfillmentStatus.DRAFT,
    SalesOrderFulfillmentStatus.CONFIRMED,
    SalesOrderFulfillmentStatus.PREPARING,
    SalesOrderFulfillmentStatus.READY_FOR_DELIVERY,
    SalesOrderFulfillmentStatus.OUT_FOR_DELIVERY,
  ]),
});

export const changeSalesOrderPaymentSchema = z.object({
  ...creditLimitOverrideFields,
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  paidAmount: moneySchema,
  debtDueDate: dateSchema.optional().nullable(),
  reason: noteSchema(AUTO_NOTE.orderPaymentChanged, typedReason),
  accountPassword: ignoredAccountPassword,
});

export const createSalesOrderDebtSchema = z.object({
  ...creditLimitOverrideFields,
  dueDate: dateSchema,
  description: userTextSchema({ field: 'Description', min: 1, max: 200 }).optional(),
  notes: optionalText('Notes', 1000),
});

export const createSalesOrderInstallmentPlanSchema = z.object({
  startDate: dateSchema,
  installmentCount: z.coerce.number().int().min(2).max(60),
  frequency: z.nativeEnum(InstallmentPlanFrequency).default(InstallmentPlanFrequency.MONTHLY),
  description: userTextSchema({ field: 'Description', min: 1, max: 200 }).optional(),
  notes: optionalText('Notes', 1000),
});

const csvEnum = <T extends Record<string, string>>(values: T) => z.string().optional().transform((value, context) => {
  if (!value) return undefined;
  const entries = value.split(',').filter(Boolean);
  const allowed = new Set(Object.values(values));
  if (entries.some((entry) => !allowed.has(entry))) {
    context.addIssue({ code: 'custom', message: 'Invalid filter value' });
    return z.NEVER;
  }
  return entries as T[keyof T][];
});

export const salesOrderListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  customerId: uuidSchema.optional(),
  salesChannel: csvEnum(SalesChannel),
  fulfillmentStatus: csvEnum(SalesOrderFulfillmentStatus),
  paymentStatus: csvEnum(SalesOrderPaymentStatus),
  settlement: csvEnum(SalesOrderSettlement),
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  awaitingStockDeduction: z.enum(['true']).transform(() => true).optional(),
  sort: z.enum(['createdDesc', 'createdAsc', 'customerAsc', 'totalDesc']).default('createdDesc'),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
});

/** Scopes the period cards to the date range the page is showing. Defaults to today. */
export const salesOrderSummaryQuerySchema = z.object({
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
});

export const salesOrderParamsSchema = z.object({ salesOrderId: uuidSchema });
export const salesOrderItemParamsSchema = salesOrderParamsSchema.extend({ itemId: uuidSchema });
export const customerSalesOrdersParamsSchema = z.object({ customerId: uuidSchema });
export const salesAuditQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
});

export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;
export type UpdateSalesOrderInput = z.infer<typeof updateSalesOrderSchema>;
export type AddSalesOrderItemInput = z.infer<typeof addSalesOrderItemSchema>;
export type UpdateSalesOrderItemInput = z.infer<typeof updateSalesOrderItemSchema>;
export type SalesOrderActionInput = z.infer<typeof salesOrderActionSchema>;
export type ReturnSalesOrderInput = z.infer<typeof returnSalesOrderSchema>;
export type SalesOrderItemActionInput = z.infer<typeof salesOrderItemActionSchema>;
export type DeductSalesOrderStockInput = z.infer<typeof deductSalesOrderStockSchema>;
export type RestoreSalesOrderStockInput = z.infer<typeof restoreSalesOrderStockSchema>;
export type CancelSalesOrderInput = z.infer<typeof cancelSalesOrderSchema>;
export type ChangeSalesOrderStatusInput = z.infer<typeof changeSalesOrderStatusSchema>;
export type RestoreSalesOrderInput = z.infer<typeof restoreSalesOrderSchema>;
export type ChangeSalesOrderPaymentInput = z.infer<typeof changeSalesOrderPaymentSchema>;
export type CreateSalesOrderDebtInput = z.infer<typeof createSalesOrderDebtSchema>;
export type CreateSalesOrderInstallmentPlanInput = z.infer<typeof createSalesOrderInstallmentPlanSchema>;
export type SalesOrderListQueryInput = z.infer<typeof salesOrderListQuerySchema>;
export type SalesOrderSummaryQueryInput = z.infer<typeof salesOrderSummaryQuerySchema>;
export type SalesOrderParamsInput = z.infer<typeof salesOrderParamsSchema>;
export type SalesOrderItemParamsInput = z.infer<typeof salesOrderItemParamsSchema>;
export type CustomerSalesOrdersParamsInput = z.infer<typeof customerSalesOrdersParamsSchema>;
export type SalesAuditQueryInput = z.infer<typeof salesAuditQuerySchema>;
