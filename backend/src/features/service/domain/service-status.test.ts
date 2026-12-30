import { ServiceJobStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  assertServiceDateOrder,
  assertStatusTransitionAllowed,
  isRoutineForwardTransition,
  isStaffHandBack,
  requiredDateForTransition,
} from './service-status';

describe('service status rules', () => {
  it('blocks terminal transitions outside reopen', () => {
    expect(() =>
      assertStatusTransitionAllowed(ServiceJobStatus.CANCELLED, ServiceJobStatus.RECEIVED)
    ).toThrow('reopen');
  });

  it('distinguishes routine forward and sensitive transitions', () => {
    expect(isRoutineForwardTransition(ServiceJobStatus.RECEIVED, ServiceJobStatus.IN_WORKSHOP_REPAIR)).toBe(true);
    expect(isRoutineForwardTransition(ServiceJobStatus.READY_FOR_PICKUP, ServiceJobStatus.RECEIVED)).toBe(false);
    expect(isRoutineForwardTransition(ServiceJobStatus.READY_FOR_PICKUP, ServiceJobStatus.DELIVERED_TO_CUSTOMER)).toBe(false);
    expect(isStaffHandBack(ServiceJobStatus.READY_FOR_PICKUP, ServiceJobStatus.DELIVERED_TO_CUSTOMER)).toBe(true);
    for (const target of [ServiceJobStatus.PRODUCT_EXCHANGE, ServiceJobStatus.NOT_REPAIRABLE, ServiceJobStatus.CANCELLED])
      expect(isStaffHandBack(ServiceJobStatus.READY_FOR_PICKUP, target)).toBe(false);
    expect(isStaffHandBack(ServiceJobStatus.IN_WORKSHOP_REPAIR, ServiceJobStatus.DELIVERED_TO_CUSTOMER)).toBe(false);
  });

  it('leaves the return to the company to an admin, and keeps the repair open after it', () => {
    for (const from of [ServiceJobStatus.RECEIVED, ServiceJobStatus.SENT_TO_COMPANY]) expect(isRoutineForwardTransition(from, ServiceJobStatus.RETURNED_TO_COMPANY)).toBe(false);
    expect(isRoutineForwardTransition(ServiceJobStatus.RETURNED_TO_COMPANY, ServiceJobStatus.READY_FOR_PICKUP)).toBe(true);
    expect(() => assertStatusTransitionAllowed(ServiceJobStatus.RETURNED_TO_COMPANY, ServiceJobStatus.PRODUCT_EXCHANGE)).not.toThrow();
    expect(requiredDateForTransition(ServiceJobStatus.SENT_TO_COMPANY, ServiceJobStatus.RETURNED_TO_COMPANY)).toBe('returnedToCompanyDate');
  });

  it('returns required transition dates', () => {
    expect(requiredDateForTransition(ServiceJobStatus.IN_WORKSHOP_REPAIR, ServiceJobStatus.SENT_TO_COMPANY)).toBe('sentToCompanyDate');
    expect(requiredDateForTransition(ServiceJobStatus.SENT_TO_COMPANY, ServiceJobStatus.READY_FOR_PICKUP)).toBe('receivedFromCompanyDate');
    expect(requiredDateForTransition(ServiceJobStatus.READY_FOR_PICKUP, ServiceJobStatus.DELIVERED_TO_CUSTOMER)).toBe('returnedToCustomerDate');
    expect(requiredDateForTransition(ServiceJobStatus.READY_FOR_PICKUP, ServiceJobStatus.PRODUCT_EXCHANGE)).toBe('returnedToCustomerDate');
    expect(requiredDateForTransition(ServiceJobStatus.RECEIVED, ServiceJobStatus.COMPANY_HOME_MAINTENANCE)).toBeNull();
  });

  it('enforces chronological business dates', () => {
    expect(() => assertServiceDateOrder({
      serviceCreatedDate: '2026-07-20',
      sentToCompanyDate: '2026-07-19',
    })).toThrow('cannot be earlier');
  });
});
