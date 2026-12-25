import { z } from 'zod';
import { ignoredAccountPassword } from '../../../validators/ignored-account-password';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { MAX_PRODUCT_IMPORT_BYTES, MAX_PRODUCT_IMPORT_ROWS } from './product-import.parser';
import { ALL_PRODUCT_IMPORT_BRANDS } from './product-catalog-defaults';

const categoryMappingsSchema = z.record(z.string().trim().min(1).max(120), databaseUuidSchema('Invalid category ID').nullable());

export const createProductImportSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  csvText: z.string().min(1).max(MAX_PRODUCT_IMPORT_BYTES),
  sourceSystem: z.string().trim().min(2).max(80),
  brand: z.string().trim().min(1).max(120).default(ALL_PRODUCT_IMPORT_BRANDS),
}).strict();

export const productImportParamsSchema = z.object({ importId: databaseUuidSchema('Invalid product import ID') });

export const updateProductImportSchema = z.object({
  updatedAt: z.string().datetime().optional(),
  categoryMappings: categoryMappingsSchema.optional(),
  rowEdits: z.array(z.object({
    rowNumber: z.number().int().positive(),
    name: z.string().trim().min(1).max(200).optional(),
    brand: z.string().trim().max(120).nullable().optional(),
    model: z.string().trim().min(1).max(120).optional(),
  }).strict()).max(MAX_PRODUCT_IMPORT_ROWS).optional(),
}).strict();

const importDecisionSchema = z.object({
  rowNumber: z.number().int().positive(),
  action: z.enum(['CREATE', 'MERGE', 'COMBINE', 'EXCLUDE']),
  targetProductId: databaseUuidSchema('Invalid target product ID').optional(),
  targetRowNumber: z.number().int().positive().optional(),
  mergeFields: z.array(z.enum(['name', 'model', 'brand', 'category', 'specifications'])).max(5).optional(),
  /** Replaces the file's quantity; only accepted for a row whose sole issue is its quantity. */
  quantity: z.number().int().min(0).max(100_000).optional(),
  placeUnassignedIn: databaseUuidSchema().optional(),
  expectedStock: z.object({
    branchId: databaseUuidSchema('Invalid branch ID'),
    quantity: z.number().int().nonnegative(),
    counted: z.boolean(),
    unassignedQuantity: z.number().int().nonnegative(),
    /** What the chosen warehouse held when the file was reviewed. */
    warehouseQuantity: z.number().int().nonnegative().optional(),
  }).strict().optional(),
  inventoryAction: z.enum(['KEEP', 'OPEN_BRANCH', 'OPENING', 'RECONCILE']).optional(),
}).strict().superRefine((value, context) => {
  if (value.action === 'MERGE' && !value.targetProductId) {
    context.addIssue({ code: 'custom', path: ['targetProductId'], message: 'Select the existing product to merge into' });
  }
  if (value.action === 'COMBINE' && !value.targetRowNumber) {
    context.addIssue({ code: 'custom', path: ['targetRowNumber'], message: 'Select the CSV row to combine into' });
  }
});

export const commitProductImportSchema = z.object({
  decisions: z.array(importDecisionSchema).max(MAX_PRODUCT_IMPORT_ROWS),
  /** The warehouse the file's stock stands in; absent is the shop floor. A count
   * then counts that warehouse only. */
  warehouseId: databaseUuidSchema().optional(),
  accountPassword: ignoredAccountPassword,
}).strict();

export const previewCostFillSchema = z.object({
  csvText: z.string().min(1).max(MAX_PRODUCT_IMPORT_BYTES).optional(),
}).strict();

export const applyCostFillSchema = z.object({
  items: z.array(z.object({
    productId: databaseUuidSchema('Invalid product ID'),
    costUsd: z.string().regex(/^\d{1,10}\.\d{2}$/, 'Cost must be a USD amount').refine((value) => Number(value) > 0, 'Cost must be more than zero'),
  }).strict()).min(1, 'Select at least one product').max(MAX_PRODUCT_IMPORT_ROWS),
}).strict();

export type PreviewCostFillInput = z.infer<typeof previewCostFillSchema>;
export type ApplyCostFillInput = z.infer<typeof applyCostFillSchema>;
export type CreateProductImportInput = z.infer<typeof createProductImportSchema>;
export type ProductImportParamsInput = z.infer<typeof productImportParamsSchema>;
export type UpdateProductImportInput = z.infer<typeof updateProductImportSchema>;
export type CommitProductImportInput = z.infer<typeof commitProductImportSchema>;
export type ProductImportDecision = z.infer<typeof importDecisionSchema>;
