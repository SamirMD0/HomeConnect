import { Currency, LabelBarcodeSource, PricingCalculationMode } from '@prisma/client';
import { z } from 'zod';
import { ignoredAccountPassword } from '../../../validators/ignored-account-password';
import { compareMoney } from '../../financial/domain/money';
import { isDecimalAtMost } from '../../../validators/decimal-bounds';
import { userTextSchema } from '../../../validators/user-text';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { MAX_PRODUCT_SPECIFICATIONS, MAX_PRODUCT_SPECIFICATIONS_BYTES, normalizeProductSpecifications, serializedSpecificationsSize } from './product-specifications';
import { PRODUCT_SKU_PATTERN } from './product-sku';
import { PRODUCT_STOCK_FILTERS } from './product-stock';
import { MAX_PRODUCT_FEATURES, normalizeProductPricingCardFeatures } from './product-pricing-card-features';
import { AUTO_NOTE, noteSchema, optionalNote } from '../../../lib/automatic-notes';

const uuidSchema = databaseUuidSchema('Invalid product ID');
const moneyPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
const emptyToNull = (value: unknown) => typeof value === 'string' && value.trim() === '' ? null : value;
const optionalMoneySchema = z.preprocess(
  emptyToNull,
  z.string().trim().regex(moneyPattern, 'Money must be a non-negative decimal string with up to 2 decimal places').optional().nullable()
);
const barcodeSchema = z.preprocess(
  emptyToNull,
  z.string().trim().min(4, 'Barcode must be at least 4 characters').max(64, 'Barcode is too long')
    .regex(/^[A-Za-z0-9-]+$/, 'Barcode may contain only letters, numbers, and hyphens').optional().nullable()
);
const imageUrlSchema = z.preprocess(
  emptyToNull,
  z.string().trim().max(2048, 'Image URL is too long')
    .refine((value) => {
      try {
        const { protocol } = new URL(value);
        return protocol === 'http:' || protocol === 'https:';
      } catch {
        return false;
      }
    }, 'Image URL must be a valid http:// or https:// address')
    .optional().nullable()
);
const optionalUserText = (field: string, max: number) => z.preprocess(
  emptyToNull,
  userTextSchema({ field, max }).optional().nullable()
);

const percentPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;
const pricingPercent = (maximum = '999.999') => z.preprocess(
  emptyToNull,
  z.string().trim().regex(percentPattern, 'Use a non-negative percentage with up to 3 decimal places')
    .refine((value) => isDecimalAtMost(value, maximum), `Percentage cannot exceed ${maximum}`).optional().nullable()
);
const positiveCost = z.preprocess(
  emptyToNull,
  z.string().trim().regex(moneyPattern, 'Cost must have up to 2 decimal places')
    // parseMoney throws on malformed input, and a throw escapes safeParse — so the
    // comparison is guarded and a bad value falls through to the regex message.
    .refine((value) => { try { return compareMoney(value, '0.00') > 0; } catch { return false; } },
      'Cost price must be greater than zero').optional().nullable()
);
const productPricingValues = {
  costPrice: positiveCost,
  priceCurrency: z.nativeEnum(Currency).optional(),
  pricingPresetId: z.preprocess(emptyToNull, z.string().uuid().optional().nullable()),
  useCustomPricing: z.boolean().optional(),
  installmentEnabled: z.boolean().optional(),
  customExpensePercent: pricingPercent(),
  customProfitPercent: pricingPercent(),
  customDiscountBufferPercent: pricingPercent(),
  customInstallmentMarkupPercent: pricingPercent(),
  customDownPaymentPercent: pricingPercent('100'),
  customInstallmentMonths: z.preprocess(emptyToNull, z.coerce.number().int().min(1).max(120).optional().nullable()),
  customCalculationMode: z.preprocess(emptyToNull, z.nativeEnum(PricingCalculationMode).optional().nullable()),
};
const productTaxValues = {
  taxProfileId: z.preprocess(emptyToNull, z.string().uuid().optional().nullable()),
  priceIncludesVat: z.boolean().optional(),
};

const PRICING_VALUE_FIELDS = [
  'costPrice', 'pricingPresetId', 'customExpensePercent', 'customProfitPercent',
  'customDiscountBufferPercent', 'customInstallmentMarkupPercent',
  'customDownPaymentPercent', 'customInstallmentMonths', 'customCalculationMode',
] as const;

const productValues = {
  name: userTextSchema({ field: 'Product name', min: 1, max: 200 }),
  model: userTextSchema({ field: 'Model', min: 1, max: 120 }),
  barcode: barcodeSchema,
  brand: optionalUserText('Brand', 120),
  categoryId: databaseUuidSchema('Invalid category ID').transform((id) => id.toLowerCase()).nullable().optional(),
  price: optionalMoneySchema,
  discount: optionalMoneySchema,
  imageUrl: imageUrlSchema,
  notes: optionalUserText('Notes', 2000),
  labelBarcodeSource: z.nativeEnum(LabelBarcodeSource).optional(),
  pricingCardTemplateId: z.preprocess(emptyToNull, z.string().uuid().optional().nullable()),
  specifications: z.array(z.object({
    label: userTextSchema({ field: 'Specification label', max: 64 }),
    value: userTextSchema({ field: 'Specification value', max: 256 }),
  })).max(MAX_PRODUCT_SPECIFICATIONS).transform(normalizeProductSpecifications)
    .refine((entries) => serializedSpecificationsSize(entries) <= MAX_PRODUCT_SPECIFICATIONS_BYTES, 'Specifications cannot exceed 8 KB').optional(),
  specificationNotes: optionalUserText('Specification notes', 4000),
  featureHighlights: z.array(z.object({
    iconCode: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Feature icon code must be kebab-case').max(80),
    label: optionalUserText('Feature label', 100),
    value: optionalUserText('Feature value', 120),
    position: z.number().int().min(1).max(MAX_PRODUCT_FEATURES),
  }).strict()).max(MAX_PRODUCT_FEATURES).transform(normalizeProductPricingCardFeatures).optional(),
};

export const productSkuSchema = z.string().trim().toUpperCase().min(4).max(32)
  .regex(PRODUCT_SKU_PATTERN, 'SKU may contain only uppercase letters, numbers, and hyphens');

function validateDiscount(
  values: { price?: string | null; discount?: string | null },
  context: z.RefinementCtx
) {
  if (
    values.price != null && values.discount != null &&
    moneyPattern.test(values.price) && moneyPattern.test(values.discount) &&
    compareMoney(values.discount, values.price) > 0
  ) {
    context.addIssue({ code: 'custom', path: ['discount'], message: 'Discount cannot exceed price' });
  }
}

export const createProductSchema = z.object({
  ...productValues,
  ...productPricingValues,
  ...productTaxValues,
  trackStock: z.boolean().optional(),
  lowStockThreshold: z.number().int('Low stock threshold must be an integer').min(0).nullable().optional(),
  /** Repeat-safe create: the same key returns the product it made (phone actions). */
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  accountPassword: ignoredAccountPassword,
}).strict().superRefine((values, context) => {
  validateDiscount(values, context);
  validateCustomPricing(values, context);
  validateLabelBarcodeSource(values, context);
  validateCurrencyMoney(values, context);
});

export const updateProductSchema = z
  .object({
    name: productValues.name.optional(),
    model: productValues.model.optional(),
    barcode: productValues.barcode,
    brand: productValues.brand,
    categoryId: productValues.categoryId,
    price: productValues.price,
    discount: productValues.discount,
    imageUrl: productValues.imageUrl,
    notes: productValues.notes,
    labelBarcodeSource: productValues.labelBarcodeSource,
    pricingCardTemplateId: productValues.pricingCardTemplateId,
    specifications: productValues.specifications,
    specificationNotes: productValues.specificationNotes,
    featureHighlights: productValues.featureHighlights,
    accountPassword: ignoredAccountPassword,
  })
  // Strict so that a pricing field posted here is a 400 rather than a silent
  // strip. Cost and the pricing percentages belong to updateProductPricingSchema,
  // which is admin-only; this endpoint must never look like a
  // way around it.
  .strict()
  .superRefine((values, context) => {
    validateDiscount(values, context);
    });

export const updateProductFeaturesSchema = z.object({
  featureHighlights: productValues.featureHighlights.unwrap(),
  accountPassword: ignoredAccountPassword,
}).strict();

/**
 * Archive and restore: admin only, with a fresh check that the user is still an
 * admin, but no typed reason and no password (owner decision, 2.10.x). The audit
 * gets a fixed reason. An older client that still sends a reason is accepted.
 */
export const productActionSchema = z.object({
  reason: optionalNote(userTextSchema({ field: 'Reason', max: 1000 })),
  accountPassword: ignoredAccountPassword,
});

export const normalizeProductBrandsSchema = z.object({
  sourceBrands: z.array(userTextSchema({ field: 'Source brand', min: 1, max: 120 }))
    .min(1, 'Select at least one source brand')
    .max(20, 'Select at most 20 source brands')
    .refine((values) => new Set(values).size === values.length, 'Source brands must be unique'),
  targetBrand: userTextSchema({ field: 'Target brand', min: 1, max: 120 }),
  reason: noteSchema(AUTO_NOTE.brandsTidied, userTextSchema({ field: 'Reason', max: 1000 })),
  dryRun: z.boolean().optional().default(false),
}).strict();

// SKU and stock settings are ordinary admin work as of v1.8.1: role-gated by the
// route, audited with a server-generated reason, no password, no typed reason.
export const updateProductSkuSchema = z.object({ sku: productSkuSchema }).strict();
export const regenerateProductSkuSchema = z.object({}).strict();
export const updateProductStockSchema = z.object({
  trackStock: z.boolean(),
  lowStockThreshold: z.number().int('Low stock threshold must be an integer').min(0).nullable(),
}).strict();

export const productParamsSchema = z.object({ productId: uuidSchema });

export const productListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  isActive: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? undefined : value === 'true'),
  brand: z.string().trim().max(120).optional(),
  categoryId: z.union([databaseUuidSchema('Invalid category ID'), z.literal('uncategorized')]).transform((id) => id.toLowerCase()).optional(),
  hasBarcode: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? undefined : value === 'true'),
  trackStock: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? undefined : value === 'true'),
  stockStatus: z.enum(PRODUCT_STOCK_FILTERS).optional(),
  /** Admin only: products with no cost (see isProductCostMissing). Ignored for other roles. */
  costMissing: z.preprocess((value) => value === 'true' ? true : undefined, z.literal(true).optional()),
  /** The template a product's price card resolves to, and products that resolve to none. */
  cardTemplateId: databaseUuidSchema('Invalid template ID').transform((id) => id.toLowerCase()).optional(),
  missingCardTemplate: z.preprocess((value) => value === 'true' ? true : undefined, z.literal(true).optional()),
  sortBy: z.enum(['name', 'model', 'brand', 'price', 'stock', 'createdAt', 'updatedAt']).default('name'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
});

/** Upper bound for one bulk archive or delete, chosen or matched. */
export const MAX_BULK_PRODUCTS = 5000;

/**
 * The list filters, sent as the list page sends them. The status is not here:
 * archive always works on active products and delete on archived ones.
 */
export const productBulkMatchingSchema = productListQuerySchema.pick({
  search: true, brand: true, categoryId: true, hasBarcode: true, trackStock: true, stockStatus: true, costMissing: true,
}).strict();

/**
 * Bulk archive and delete: admin only, no typed reason and no password. Either
 * the chosen ids, or every product matching the list filters. The second form
 * carries the count the admin confirmed, so a list that changed in between is
 * refused instead of acting on products nobody saw.
 */
export const bulkProductActionSchema = z.object({
  productIds: z.array(uuidSchema).min(1, 'Select at least one product').max(MAX_BULK_PRODUCTS, `Select at most ${MAX_BULK_PRODUCTS} products`).optional(),
  matching: productBulkMatchingSchema.optional(),
  expectedCount: z.number().int().positive().max(MAX_BULK_PRODUCTS).optional(),
  accountPassword: ignoredAccountPassword,
}).strict().superRefine((value, context) => {
  if (Boolean(value.productIds) === Boolean(value.matching)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Send either the selected products or the list filters', path: ['productIds'] });
  }
  if (value.matching && value.expectedCount === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Confirm how many products match', path: ['expectedCount'] });
  }
});

/**
 * Deliberately permissive: it only asserts that a code was sent and that it is
 * not large enough to be an attack. Whether the code is usable is decided by
 * `normalizeScanCode`, so a junk scan comes back as a 200 with status
 * `INVALID_CODE` — a state the scanner UI can show — instead of a 400 the
 * scanning workflow would have to translate.
 */
export const productScanQuerySchema = z.object({
  code: z.string().min(1, 'Scan code is required').max(1024, 'Scan code is too long'),
});

export const productDuplicateQuerySchema = z.object({
  name: userTextSchema({ field: 'Product name', min: 1, max: 200 }).optional(),
  model: userTextSchema({ field: 'Model', min: 1, max: 120 }).optional(),
  brand: z.preprocess(emptyToNull, userTextSchema({ field: 'Brand', max: 120 }).optional().nullable()),
  barcode: barcodeSchema,
  sku: z.preprocess(emptyToNull, productSkuSchema.optional().nullable()),
  excludeProductId: uuidSchema.optional(),
}).strict().superRefine((values, context) => {
  if ((values.name && values.model) || values.barcode || values.sku) return;
  context.addIssue({
    code: 'custom',
    message: 'Provide name and model, barcode, or SKU for duplicate checking',
  });
});

export const productServiceJobsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(10),
});

export const productAuditQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
});

export const updateProductPricingSchema = z.object({
  ...productPricingValues,
  ...productTaxValues,
  reason: noteSchema(AUTO_NOTE.priceChanged, userTextSchema({ field: 'Reason', max: 1000 })),
  accountPassword: ignoredAccountPassword,
}).strict().superRefine((values, context) => {
  const fields = Object.keys(values).filter((field) => !['reason', 'accountPassword'].includes(field));
  if (fields.length === 0) context.addIssue({ code: 'custom', message: 'At least one pricing field is required' });
  validateCustomPricing(values, context);
  validateCurrencyMoney(values, context);
});

function validateCurrencyMoney(values: Record<string, unknown>, context: z.RefinementCtx) {
  if (values.priceCurrency !== Currency.LBP) return;
  for (const field of ['price', 'discount', 'costPrice'] as const) {
    const value = values[field];
    if (typeof value === 'string' && !/^\d+(?:\.0{1,2})?$/.test(value)) {
      context.addIssue({ code: 'custom', path: [field], message: 'LBP money amounts must be whole numbers' });
    }
  }
}

function validateCustomPricing(values: Record<string, unknown>, context: z.RefinementCtx) {
  const hasPricingConfiguration = PRICING_VALUE_FIELDS.some((field) => values[field] != null)
    || values.useCustomPricing === true
    || values.installmentEnabled === true;
  if (hasPricingConfiguration && values.costPrice == null) {
    context.addIssue({ code: 'custom', path: ['costPrice'], message: 'Cost price is required for product pricing' });
  }
  if (values.useCustomPricing !== true) return;
  const fields = ['customExpensePercent','customProfitPercent','customDiscountBufferPercent','customCalculationMode',
    ...(values.installmentEnabled === true ? ['customInstallmentMarkupPercent','customDownPaymentPercent','customInstallmentMonths'] as const : [])];
  for (const field of fields) {
    if (values[field] == null) context.addIssue({ code: 'custom', path: [field], message: 'Required when custom pricing is enabled' });
  }
}

function validateLabelBarcodeSource(
  values: { labelBarcodeSource?: LabelBarcodeSource; barcode?: string | null },
  context: z.RefinementCtx
) {
  if (values.labelBarcodeSource === LabelBarcodeSource.MANUFACTURER && !values.barcode) {
    context.addIssue({
      code: 'custom',
      path: ['barcode'],
      message: 'A manufacturer barcode is required when it is selected for the label',
    });
  }
}

export const productPricingPreviewQuerySchema = z.object({ installmentMonths: z.coerce.number().int().min(1).max(120).optional() });
const pricingCardQueryFields = {
  templateId: z.string().uuid().optional(),
  validUntil: z.string().date().optional(),
  featureCodes: z.string().optional().transform((value) => value === undefined ? undefined : [
    ...new Set(value.split(',').map((code) => code.trim().toLowerCase()).filter(Boolean)),
  ]).pipe(z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(MAX_PRODUCT_FEATURES).optional()),
};
export const productLabelQuerySchema = z.object({
  includePriceCode: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  includePrice: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  ...pricingCardQueryFields,
});

/**
 * One print run is capped so a stray "select everything" cannot turn into a
 * thousand-label query string. The frontend caps first and says so; this is the
 * backstop.
 */
export const MAX_LABEL_SELECTION = 100;

export const productLabelsQuerySchema = z.object({
  ids: z.string()
    .transform((csv) => [...new Set(csv.split(',').map((value) => value.trim()).filter(Boolean))])
    .pipe(
      z.array(uuidSchema)
        .min(1, 'Select at least one product')
        .max(MAX_LABEL_SELECTION, `Select at most ${MAX_LABEL_SELECTION} products`)
    ),
  includePriceCode: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  includePrice: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  includeArchived: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  ...pricingCardQueryFields,
});
export const productPricingCardQuerySchema = productLabelQuerySchema;
export const productPricingCardsQuerySchema = productLabelsQuerySchema;
export const productPricingCardIndexQuerySchema = z.object({
  ids: productLabelsQuerySchema.shape.ids,
});

const labelSecretOverrideFields = {
  includePriceCode: z.boolean(),
  includePrice: z.boolean(),
  hiddenPricingPresetId: z.string().uuid(),
  encodingPresetId: z.string().uuid(),
  manualDiscountStages: z.array(z.number().int().min(1).max(99)).min(1).max(12).optional(),
  accountPassword: ignoredAccountPassword,
};

export const productLabelOverrideSchema = z.object(labelSecretOverrideFields).strict();
export const productPricingCardOverrideSchema = productLabelOverrideSchema.extend({
  templateId: z.string().uuid(),
  validUntil: z.string().date().optional(),
  featureCodes: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(MAX_PRODUCT_FEATURES).optional(),
}).strict();
export const productLabelsOverrideSchema = z.object({
  ids: z.array(uuidSchema).min(1).max(MAX_LABEL_SELECTION),
  includeArchived: z.boolean().default(false),
  ...labelSecretOverrideFields,
}).strict();

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type UpdateProductFeaturesInput = z.infer<typeof updateProductFeaturesSchema>;
export type ProductActionInput = z.infer<typeof productActionSchema>;
export type NormalizeProductBrandsInput = z.infer<typeof normalizeProductBrandsSchema>;
export type ProductParamsInput = z.infer<typeof productParamsSchema>;
export type ProductListQueryInput = z.infer<typeof productListQuerySchema>;
export type BulkProductActionInput = z.infer<typeof bulkProductActionSchema>;
export type ProductBulkMatchingInput = z.infer<typeof productBulkMatchingSchema>;
export type ProductAuditQueryInput = z.infer<typeof productAuditQuerySchema>;
export type ProductDuplicateQueryInput = z.infer<typeof productDuplicateQuerySchema>;
export type ProductScanQueryInput = z.infer<typeof productScanQuerySchema>;
export type ProductServiceJobsQueryInput = z.infer<typeof productServiceJobsQuerySchema>;
export type UpdateProductPricingInput = z.infer<typeof updateProductPricingSchema>;
export type ProductPricingPreviewQueryInput = z.infer<typeof productPricingPreviewQuerySchema>;
export type ProductLabelOverrideInput = z.infer<typeof productLabelOverrideSchema>;
export type ProductPricingCardOverrideInput = z.infer<typeof productPricingCardOverrideSchema>;
export type ProductLabelsOverrideInput = z.infer<typeof productLabelsOverrideSchema>;
export type UpdateProductSkuInput = z.infer<typeof updateProductSkuSchema>;
export type UpdateProductStockInput = z.infer<typeof updateProductStockSchema>;
export type ProductLabelQueryInput = z.infer<typeof productLabelQuerySchema>;
export type ProductLabelsQueryInput = z.infer<typeof productLabelsQuerySchema>;
export type ProductPricingCardQueryInput = z.infer<typeof productPricingCardQuerySchema>;
export type ProductPricingCardsQueryInput = z.infer<typeof productPricingCardsQuerySchema>;
export type ProductPricingCardIndexQueryInput = z.infer<typeof productPricingCardIndexQuerySchema>;
