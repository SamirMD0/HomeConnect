import { z } from 'zod';
import { userTextSchema } from '../../../validators/user-text';
import { nullableNote } from '../../../lib/automatic-notes';

export const creditLimitOverrideFields = {
  overrideCreditLimit: z.boolean().optional(),
  creditLimitOverrideReason: nullableNote(userTextSchema({ field: 'Credit-limit override reason', max: 1000 })),
  accountPassword: z.string().optional(),
};
