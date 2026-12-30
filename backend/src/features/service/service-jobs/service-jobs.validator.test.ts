import { ServiceRequestType, ServiceRoutingDecision } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { changeServiceStatusSchema, createServiceJobSchema, serviceJobListQuerySchema } from './service-jobs.validator';

const base = {
  customerId: '11111111-1111-4111-8111-111111111111',
  requestType: ServiceRequestType.WORKSHOP_DROP_OFF,
  issueDescription: 'Does not cool',
  serviceCreatedDate: '2026-07-29',
};

describe('service job validation', () => {
  it('accepts either a linked or manual product', () => {
    expect(createServiceJobSchema.parse({ ...base, productId: '22222222-2222-4222-8222-222222222222' }).productId).toBeTruthy();
    expect(createServiceJobSchema.parse({ ...base, manualProductName: 'براد' }).manualProductName).toBe('براد');
  });

  it('rejects both/neither product modes and conditional omissions', () => {
    expect(() => createServiceJobSchema.parse(base)).toThrow();
    expect(() => createServiceJobSchema.parse({ ...base, productId: '22222222-2222-4222-8222-222222222222', manualProductName: 'Fan' })).toThrow();
    expect(() => createServiceJobSchema.parse({ ...base, manualProductName: 'Fan', requestType: ServiceRequestType.PART_REPLACEMENT })).toThrow('Requested part');
    expect(() => createServiceJobSchema.parse({ ...base, manualProductName: 'Fan', routingDecision: ServiceRoutingDecision.COMPANY })).toThrow('Company name');
  });

  it('takes a whole quantity from 1 to 999, and none from an older screen', () => {
    const ok = (quantity: unknown) => createServiceJobSchema.safeParse({ ...base, manualProductName: 'Fan', quantity }).success;
    expect([1, 3, 999, undefined].map(ok)).toEqual([true, true, true, true]);
    expect([0, -1, 1.5, 1000, '3'].map(ok)).toEqual([false, false, false, false, false]);
  });

  it('refuses a day that does not exist', () => {
    for (const day of ['2026-99-99', '2026-02-31']) {
      expect(serviceJobListQuerySchema.safeParse({ dateFrom: day }).success).toBe(false);
      expect(changeServiceStatusSchema.safeParse({ status: 'SENT_TO_COMPANY', sentToCompanyDate: day }).success).toBe(false);
    }
    expect(serviceJobListQuerySchema.safeParse({ dateFrom: '2028-02-29' }).success).toBe(true);
  });

  it('takes the repair answers only with the status they belong to', () => {
    const id = '22222222-2222-4222-8222-222222222222';
    const ok = (input: object) => changeServiceStatusSchema.safeParse(input).success;
    expect(ok({ status: 'IN_WORKSHOP_REPAIR', repairById: id })).toBe(true);
    expect(ok({ status: 'READY_FOR_PICKUP', repairById: id })).toBe(false);
    expect(ok({ status: 'SENT_TO_COMPANY', warrantyStatus: 'NO_WARRANTY', estimatedPrice: '25.50' })).toBe(true);
    expect(ok({ status: 'RECEIVED', estimatedPrice: '25.50' })).toBe(false);
    expect(ok({ status: 'SENT_TO_COMPANY', supplierId: id, companyName: 'Other' })).toBe(false);
    expect(ok({ status: 'SENT_TO_COMPANY', estimatedPrice: '-1' })).toBe(false);
    const returned = { status: 'RETURNED_TO_COMPANY', supplierId: id, returnedToCompanyDate: '2026-08-05' };
    expect(ok({ ...returned, returnAmount: '40.50' })).toBe(true);
    expect(ok({ ...returned, returnAmount: '0' })).toBe(false);
    expect(ok({ ...returned, companyName: 'Typed' })).toBe(false);
    expect(ok({ status: 'READY_FOR_PICKUP', returnAmount: '40' })).toBe(false);
  });

  it('parses the delivered visibility flag without making it the default', () => {
    expect(serviceJobListQuerySchema.parse({}).includeDelivered).toBe(false);
    expect(serviceJobListQuerySchema.parse({ includeDelivered: 'true' }).includeDelivered).toBe(true);
  });
});
