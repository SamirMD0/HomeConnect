import { z } from 'zod';
import { parseBusinessDate } from '../../financial';

const date = z.string().refine((value) => {
  try { parseBusinessDate(value); return true; } catch { return false; }
}, 'Must use a valid YYYY-MM-DD business date');

export const reportRowsQuerySchema = z.object({
  period: z.enum(['thisMonth', 'lastMonth', 'custom', 'thisWeek', 'today']).default('thisMonth'),
  from: date.optional(),
  to: date.optional(),
  // Sent by the PC screen only; without pageSize the answer holds every row (phones, print).
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
}).superRefine((value, context) => {
  if (value.period === 'custom' && (!value.from || !value.to)) {
    context.addIssue({ code: 'custom', message: 'Choose both a “From” date and a “To” date.' });
  }
  if (value.from && value.to && value.from > value.to) {
    context.addIssue({ code: 'custom', path: ['from'], message: 'The “From” date is after the “To” date.' });
  }
});

export type ReportRowsQueryInput = z.infer<typeof reportRowsQuerySchema>;
