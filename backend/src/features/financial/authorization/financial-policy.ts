import { Role } from '@prisma/client';
import { AuthorizationError } from '../../../lib/errors';
import { requireRole } from '../../../middleware/role.middleware';
import { FinancialMutationAction, FinancialMutationUser } from '../domain/financial-types';

export const ADMIN_FINANCIAL_MUTATION_ACTIONS: FinancialMutationAction[] = [
  'create_debt',
  'create_installment_plan',
  'cancel_debt',
  'cancel_installment_plan',
  'void_payment',
];

export const requireFinancialAdmin = requireRole([Role.ADMIN]);
export const requireFinancialPaymentRecorder = requireRole([Role.ADMIN, Role.EMPLOYEE, Role.ACCOUNTANT]);

export function assertCanPerformFinancialMutation(
  user: FinancialMutationUser | undefined,
  action: FinancialMutationAction
): void {
  if (action === 'record_payment') {
    if (!user || ![Role.ADMIN, Role.EMPLOYEE, Role.ACCOUNTANT].includes(user.role as Role)) throw new AuthorizationError('This account cannot record customer payments');
    return;
  }
  if (!ADMIN_FINANCIAL_MUTATION_ACTIONS.includes(action)) {
    throw new AuthorizationError('Unknown financial mutation action');
  }

  assertFinancialAdmin(user);
}

export function assertFinancialAdmin(user: FinancialMutationUser | undefined): void {
  if (!user) {
    throw new AuthorizationError('User not authenticated');
  }

  if (user.role !== Role.ADMIN) {
    throw new AuthorizationError('Only administrators can perform financial mutations');
  }
}
