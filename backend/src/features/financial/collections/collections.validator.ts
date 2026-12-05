import { z } from 'zod';
import { parseBusinessDate, todayInBusinessTimezone } from '../domain/business-date';
import { Decimal } from '@prisma/client/runtime/library';

const date = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid YYYY-MM-DD date')
  .refine(value => value >= todayInBusinessTimezone(), 'Date must be today or later');
const amount = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Use a USD amount with at most two decimals')
  .refine(value => new Decimal(value).greaterThan(0), 'Amount must be greater than zero');
export const createFollowUpSchema = z.object({
  customerId: z.string().uuid(),
  channel: z.enum(['CALL', 'WHATSAPP', 'IN_PERSON', 'OTHER']).default('CALL'),
  outcome: z.enum(['REMINDED', 'PROMISED', 'NO_ANSWER', 'CALL_BACK', 'DISPUTED', 'REFUSED']),
  callBackOn: date.optional(),
  note: z.string().trim().max(4000).optional(),
  promise: z.object({ amount, date }).optional(),
}).superRefine((value, ctx) => {
  if (value.outcome === 'CALL_BACK' && !value.callBackOn) ctx.addIssue({ code: 'custom', path: ['callBackOn'], message: 'Choose a call back date' });
  if (value.outcome !== 'CALL_BACK' && value.callBackOn) ctx.addIssue({ code: 'custom', path: ['callBackOn'], message: 'Call back date is only for Call back' });
  if (value.outcome === 'PROMISED' && !value.promise) ctx.addIssue({ code: 'custom', path: ['promise'], message: 'Enter the Promise to Pay amount and date' });
  if (value.outcome !== 'PROMISED' && value.promise) ctx.addIssue({ code: 'custom', path: ['promise'], message: 'Promise is only for Promised' });
});
export type CreateFollowUp = z.infer<typeof createFollowUpSchema>;
