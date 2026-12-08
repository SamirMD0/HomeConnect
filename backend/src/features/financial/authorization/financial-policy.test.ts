import { Role } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { AuthorizationError } from '../../../lib/errors';
import { assertCanPerformFinancialMutation } from './financial-policy';

describe('financial authorization policy', () => {
  it('allows admins to perform financial mutations', () => {
    expect(() =>
      assertCanPerformFinancialMutation({ userId: 'admin-id', role: Role.ADMIN }, 'record_payment')
    ).not.toThrow();
  });

  it.each([Role.EMPLOYEE, Role.ACCOUNTANT])('allows %s to record but preserves admin-only financial changes', role => {
    expect(() => assertCanPerformFinancialMutation({ userId: 'staff-id', role }, 'record_payment')).not.toThrow();
    for (const action of ['create_debt', 'create_installment_plan', 'cancel_debt', 'cancel_installment_plan', 'void_payment'] as const) {
      expect(() => assertCanPerformFinancialMutation({ userId: 'staff-id', role }, action)).toThrow(AuthorizationError);
    }
  });
});
