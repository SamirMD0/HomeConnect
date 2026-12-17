import { z } from 'zod';
import { userTextSchema } from './user-text';
import { databaseUuidSchema } from './database-uuid';

const creditLimitSchema = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Credit limit must be non-negative USD with at most two decimal places').refine((value) => Number(value) <= 9999999999.99, 'Credit limit is too large').nullable().optional();

export const createCustomerSchema = z.object({
  creditLimit: creditLimitSchema,
  name: userTextSchema({ field: 'Name', min: 2, max: 100 }),
  phone: z.string().min(5, 'Phone number must be at least 5 characters long').max(20, 'Phone number is too long'),
  address: userTextSchema({ field: 'Address', max: 255 }).optional(),
  notes: userTextSchema({ field: 'Notes', max: 1000 }).optional(),
  /**
   * The phone's quick add: a customer of this branch with the same phone digits is
   * answered (200, `matched: true`) instead of refused as a duplicate. A credit limit
   * sent with it is ignored (set it on the shop PC).
   */
  matchPhone: z.literal(true).optional(),
});

export const updateCustomerSchema = z.object({
  creditLimit: creditLimitSchema,
  name: userTextSchema({ field: 'Name', min: 2, max: 100 }).optional(),
  phone: z.string().min(5, 'Phone number must be at least 5 characters long').max(20, 'Phone number is too long').optional(),
  address: userTextSchema({ field: 'Address', max: 255 }).optional().nullable(),
  notes: userTextSchema({ field: 'Notes', max: 1000 }).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const customerQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  // Doubles as the ceiling on how many customers one financial enrichment can
  // cover, since enrichment only ever runs over the page being returned.
  limit: z.coerce.number().int().positive().max(100).default(10),
  search: z.string().optional(),
  sortBy: z.enum(['name', 'createdAt', 'updatedAt', 'outstanding', 'overdue', 'lastPayment']).optional().default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
  /** Opt-in financial figures per customer. Omitted keeps the lean payload. */
  include: z.enum(['financial']).optional(),
  filter: z.enum(['withBalance', 'overdue', 'noDebt', 'inactive', 'sameName']).optional(),
});

export const customerSuggestionsQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(3).default(3),
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type CustomerQueryInput = z.infer<typeof customerQuerySchema>;

export const customerMergeSchema = z
  .object({
    mergeCustomerId: databaseUuidSchema('Choose the customer to merge'),
    balance: z.enum(['ADD_BOTH', 'KEEP_ONLY']),
  })
  .strict();
export type CustomerMergeInput = z.infer<typeof customerMergeSchema>;

export const customerBranchTransferPreviewSchema = z.object({
  toBranchId: databaseUuidSchema('Choose a destination branch'),
});

export const customerBranchTransferSchema = z.object({
  toBranchId: databaseUuidSchema('Choose a destination branch'),
  accountPassword: z.string().optional(),
});
