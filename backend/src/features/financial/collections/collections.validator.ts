import { z } from 'zod';
import { parseBusinessDate, todayInBusinessTimezone } from '../domain/business-date';
import { Decimal } from '@prisma/client/runtime/library';
import { addDays } from './collections.domain';

const date = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid YYYY-MM-DD date');
/** A call can be logged late (someone forgot), but not in the future and not from long ago. */
export const LATE_LOGGING_DAYS = 60;
const contactDate = date.refine(value => value <= todayInBusinessTimezone(), 'The call date cannot be in the future')
  .refine(value => value >= addDays(todayInBusinessTimezone(), -LATE_LOGGING_DAYS), `The call date can be at most ${LATE_LOGGING_DAYS} days ago`);
const amount = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Use a USD amount with at most two decimals')
  .refine(value => new Decimal(value).greaterThan(0), 'Amount must be greater than zero');
export const createFollowUpSchema = z.object({
  customerId: z.string().uuid(),
  channel: z.enum(['CALL', 'WHATSAPP', 'IN_PERSON', 'OTHER']).default('CALL'),
  outcome: z.enum(['REMINDED', 'PROMISED', 'NO_ANSWER', 'CALL_BACK', 'DISPUTED', 'REFUSED']),
  /** When the call happened; defaults to today. */
  contactedOn: contactDate.optional(),
  callBackOn: date.optional(),
  note: z.string().trim().max(4000).optional(),
  promise: z.object({ amount, date }).optional(),
}).superRefine((value, ctx) => {
  if (value.outcome === 'CALL_BACK' && !value.callBackOn) ctx.addIssue({ code: 'custom', path: ['callBackOn'], message: 'Choose a call back date' });
  if (value.outcome !== 'CALL_BACK' && value.callBackOn) ctx.addIssue({ code: 'custom', path: ['callBackOn'], message: 'Call back date is only for Call back' });
  if (value.outcome === 'PROMISED' && !value.promise) ctx.addIssue({ code: 'custom', path: ['promise'], message: 'Enter the Promise to Pay amount and date' });
  if (value.outcome !== 'PROMISED' && value.promise) ctx.addIssue({ code: 'custom', path: ['promise'], message: 'Promise is only for Promised' });
  // Dates may be in the past when the call is logged late, but never before the call itself.
  const callDate = value.contactedOn ?? todayInBusinessTimezone();
  if (value.promise && value.promise.date < callDate) ctx.addIssue({ code: 'custom', path: ['promise', 'date'], message: 'The promised date cannot be before the call date' });
  if (value.callBackOn && value.callBackOn < callDate) ctx.addIssue({ code: 'custom', path: ['callBackOn'], message: 'The call back date cannot be before the call date' });
});
export type CreateFollowUp = z.infer<typeof createFollowUpSchema>;
