import { z } from 'zod';
import { AUTO_NOTE } from '../../lib/automatic-notes';
import { userTextSchema } from '../../validators/user-text';
import { ValidationError } from '../../lib/errors';
import { parseBusinessDate } from '../financial/domain/business-date';

const date = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid business date');
export const chequeDetailsSchema = z.object({
  number: userTextSchema({ field: 'Cheque number', min: 1, max: 100 }),
  bankName: userTextSchema({ field: 'Bank name', min: 1, max: 160 }),
  partyName: userTextSchema({ field: 'Drawer or payee', min: 1, max: 160 }),
  issueDate: date, dueDate: date,
  duplicateReason: userTextSchema({ field: 'Duplicate cheque note', max: 1000 }).optional(),
  /** The ticked box: this number and bank may repeat. A note alone still counts, as older screens send. */
  allowDuplicate: z.boolean().optional(),
}).strict().refine(value => value.dueDate >= value.issueDate, { path: ['dueDate'], message: 'Due date cannot precede issue date' })
  .transform(({ allowDuplicate, duplicateReason, ...details }) => {
    const note = duplicateReason?.trim() || (allowDuplicate ? AUTO_NOTE.chequeRepeated : undefined);
    return { ...details, ...(note ? { duplicateReason: note } : {}) };
  });
export type ChequeDetails = z.infer<typeof chequeDetailsSchema>;
export function parseChequeDetails(value: unknown): ChequeDetails {
  if (!value) throw new ValidationError('Cheque details are required for a cheque payment');
  const parsed = chequeDetailsSchema.safeParse(value);
  if (!parsed.success) throw new ValidationError(`Invalid cheque details: ${parsed.error.issues.map(issue => issue.message).join('; ')}`);
  return parsed.data;
}
export function chequeIdentity(input: Pick<ChequeDetails, 'number' | 'bankName'>) {
  const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  return `${normalize(input.bankName)}\n${normalize(input.number)}`;
}
