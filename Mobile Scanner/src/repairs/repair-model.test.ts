import { describe, expect, it } from 'vitest';
import {
  NO_CHOICES, allowedMoves, buildCreateJobPayload, chooseJobs, companiesOf, jobLabel, statusDay, canCancel, canHandBack, canReopen, cancelPayload, emptyJobForm, filterJobs, jobCounts, reopenPayload,
  warrantyHeadline, warrantyPayload, type JobStatus, type ServiceJobRecord, type WarrantyResult,
} from './repair-model';

const job = (over: Partial<ServiceJobRecord> = {}): ServiceJobRecord => ({
  id: 'j1', branchId: 'b', jobNumber: 'SJ-1', customer: { id: 'c', name: 'Rami', phone: '03123456' },
  product: { id: 'p', name: 'Washer', model: 'W1', brand: 'LG', barcode: '123' }, manualProduct: null, serialNumber: 'SN9',
  issueDescription: 'No spin', accessoriesReceived: null, requestType: 'WORKSHOP_DROP_OFF', requestedPartName: null, routingDecision: null,
  companyName: null, status: 'RECEIVED', warrantyStatus: 'UNKNOWN', warrantyProvider: null, warrantyExpiresAt: null, estimatedPrice: null,
  finalPrice: null, currency: 'USD', notes: null, serviceCreatedDate: '2026-12-01', homeVisitScheduledDate: null, sentToCompanyDate: null,
  receivedFromCompanyDate: null, returnedToCustomerDate: null, createdByName: 'Staff', createdAt: '', updatedAt: '', closedAt: null,
  cancelledReason: null, photos: { intake: 0, delivery: 0 }, lastChange: null, ...over,
});

describe('status moves, as the PC allows them', () => {
  it('lets staff move a job forward only, never to a final status or backwards', () => {
    expect(allowedMoves('IN_WORKSHOP_REPAIR', 'EMPLOYEE')).toEqual(['SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE', 'WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL', 'READY_FOR_PICKUP']);
    expect(canHandBack('IN_WORKSHOP_REPAIR', 'EMPLOYEE')).toBe(false);
  });
  it('lets staff hand back a job that is ready for pickup, and nothing else final', () => {
    for (const role of ['EMPLOYEE', 'ACCOUNTANT']) {
      expect(allowedMoves('READY_FOR_PICKUP', role)).toEqual(['DELIVERED_TO_CUSTOMER']);
      expect(canHandBack('READY_FOR_PICKUP', role)).toBe(true);
    }
  });
  it('lets an admin move anywhere but cancel (its own action), and hand back', () => {
    const moves = allowedMoves('READY_FOR_PICKUP', 'ADMIN');
    expect(moves).toContain('RECEIVED');
    expect(moves).toContain('DELIVERED_TO_CUSTOMER');
    expect(moves).not.toContain('CANCELLED');
    expect(moves).not.toContain('READY_FOR_PICKUP');
    expect(canHandBack('READY_FOR_PICKUP', 'ADMIN')).toBe(true);
  });
  it('offers no move on a closed job; only an admin reopens or cancels', () => {
    for (const status of ['DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'CANCELLED', 'NOT_REPAIRABLE'] as JobStatus[]) {
      expect(allowedMoves(status, 'ADMIN')).toEqual([]);
      expect(canReopen(status, 'ADMIN')).toBe(true);
      expect(canReopen(status, 'EMPLOYEE')).toBe(false);
    }
    expect(canCancel('RECEIVED', 'EMPLOYEE')).toBe(false);
    expect(canCancel('RECEIVED', 'ADMIN')).toBe(true);
  });
  it('cancels and reopens only for an admin, with an optional note', () => {
    expect(() => cancelPayload(job(), '', 'EMPLOYEE')).toThrow(/administrator/);
    expect(cancelPayload(job(), ' gone ', 'ADMIN')).toEqual({ serviceJobId: 'j1', reason: 'gone' });
    expect(reopenPayload(job({ status: 'CANCELLED' }), 'RECEIVED', '', 'ADMIN')).toEqual({ serviceJobId: 'j1', status: 'RECEIVED' });
    expect(() => reopenPayload(job({ status: 'CANCELLED' }), 'DELIVERED_TO_CUSTOMER', '', 'ADMIN')).toThrow(/reopen/);
  });
});

describe('the new job form', () => {
  const filled = { ...emptyJobForm(), customerId: 'c', customerName: 'Rami', productId: 'p', productName: 'Washer', issue: 'No spin', serialNumber: ' SN9 ', accessories: 'Hose' };
  it('builds the create payload the worker accepts, leaving out what is empty', () => {
    expect(buildCreateJobPayload(filled)).toEqual({ customerId: 'c', productId: 'p', serialNumber: 'SN9', issueDescription: 'No spin',
      accessoriesReceived: 'Hose', requestType: 'WORKSHOP_DROP_OFF' });
    expect(buildCreateJobPayload({ ...filled, productId: '', deviceName: 'Old fridge', deviceModel: 'X', estimate: '25.5', warrantyStatus: 'NO_WARRANTY' }))
      .toMatchObject({ manualProductName: 'Old fridge', manualProductModel: 'X', estimatedPrice: '25.5', warrantyStatus: 'NO_WARRANTY' });
  });
  it('sends the quantity, days and warranty details, and leaves out one unit received today', () => {
    const today = '2026-12-14';
    expect(buildCreateJobPayload({ ...filled, received: today }, today)).toEqual(buildCreateJobPayload(filled));
    expect(buildCreateJobPayload({ ...filled, quantity: 3, received: '2026-12-10', requestType: 'ON_CALL', homeVisit: '2026-12-20',
      warrantyStatus: 'UNDER_WARRANTY', warrantyProvider: 'LG', warrantyExpiry: '2027-06-01' }, today))
      .toMatchObject({ quantity: 3, serviceCreatedDate: '2026-12-10', homeVisitScheduledDate: '2026-12-20', warrantyProvider: 'LG', warrantyExpiresAt: '2027-06-01' });
    expect(() => buildCreateJobPayload({ ...filled, quantity: 0 })).toThrow(/quantity/);
    expect(() => buildCreateJobPayload({ ...filled, received: '2026-12-15' }, today)).toThrow(/future/);
  });
  it('refuses a form the PC would refuse', () => {
    expect(() => buildCreateJobPayload({ ...filled, customerId: '' })).toThrow(/customer/);
    expect(() => buildCreateJobPayload({ ...filled, productId: '' })).toThrow(/device/);
    expect(() => buildCreateJobPayload({ ...filled, issue: 'x' })).toThrow(/fault/);
    expect(() => buildCreateJobPayload({ ...filled, requestType: 'PART_REPLACEMENT' })).toThrow(/part/);
    expect(() => buildCreateJobPayload({ ...filled, estimate: 'abc' })).toThrow(/amount/);
  });
});

describe('the repairs list', () => {
  const jobs = [job({ id: 'a', status: 'READY_FOR_PICKUP' }), job({ id: 'b', status: 'WAITING_FOR_PART', serviceCreatedDate: '2026-11-01' }),
    job({ id: 'c', status: 'CANCELLED', customer: { id: 'x', name: 'Nadia', phone: null } }), job({ id: 'd', jobNumber: 'SJ-0', serialNumber: 'ZZ' })];
  it('groups by status and searches by customer, job or serial', () => {
    expect(jobCounts(jobs)).toEqual({ open: 2, company: 0, waiting: 1, ready: 1, closed: 1, all: 4 });
    expect(filterJobs(jobs, 'open').map((row) => row.id)).toEqual(['b', 'd']);
    expect(filterJobs(jobs, 'all', 'nadia').map((row) => row.id)).toEqual(['c']);
    expect(filterJobs(jobs, 'all', 'zz').map((row) => row.id)).toEqual(['d']);
  });
  it('narrows by company, warranty and when it came in', () => {
    const now = new Date(2026, 11, 14);
    const list = [job({ id: 'a', supplier: { id: 's', name: 'LG Lebanon' }, warrantyStatus: 'UNDER_WARRANTY', serviceCreatedDate: '2026-12-10' }),
      job({ id: 'b', companyName: 'Beko', serviceCreatedDate: '2026-10-01' }), job({ id: 'c', serviceCreatedDate: '2026-11-20' })];
    const ids = (over: object) => chooseJobs(list, { ...NO_CHOICES, ...over }, now).map((row) => row.id);
    expect(companiesOf(list)).toEqual(['Beko', 'LG Lebanon']);
    expect(ids({})).toEqual(['a', 'b', 'c']);
    expect(ids({ company: 'Beko' })).toEqual(['b']);
    expect(ids({ warranty: 'UNDER_WARRANTY' })).toEqual(['a']);
    expect(ids({ received: '7' })).toEqual(['a']);
    expect(ids({ received: '30' })).toEqual(['a', 'c']);
    expect(ids({ received: 'older' })).toEqual(['b']);
  });
  it('names a repair by its model, and shows the day that goes with its status', () => {
    expect(jobLabel(job())).toBe('W1 · Rami');
    expect(jobLabel(job({ product: null, manualProduct: { name: 'Old fridge', model: null, brand: null } }))).toBe('Old fridge · Rami');
    expect(statusDay(job())[0]).toBe('Received');
    expect(statusDay(job({ status: 'SENT_TO_COMPANY', sentToCompanyDate: '2026-12-05' }))[0]).toBe('Sent');
    expect(statusDay(job({ status: 'SENT_TO_COMPANY' }))[0]).toBe('Received');
    expect(statusDay(job({ status: 'RETURNED_TO_COMPANY', returnedToCompanyDate: '2026-12-06' }))[0]).toBe('Returned');
  });
});

describe('warranty check', () => {
  const result = (jobs: Partial<WarrantyResult['jobs'][number]>[]): WarrantyResult => ({ productId: 'p', serialNumber: null, updatedAt: '', purchases: [],
    jobs: jobs.map((row, index) => ({ id: String(index), jobNumber: `SJ-${index}`, status: 'RECEIVED', serialNumber: null, warrantyStatus: 'UNKNOWN',
      warrantyProvider: null, warrantyExpiresAt: null, serviceCreatedDate: '2026-12-01', customerName: 'Rami', device: null, ...row })) });
  it('needs a product or a serial', () => {
    expect(() => warrantyPayload({ customerId: 'c' })).toThrow(/serial/);
    expect(warrantyPayload({ serialNumber: ' SN ', customerId: 'c' })).toEqual({ serialNumber: 'SN', customerId: 'c' });
  });
  it('shows the PC latest warranty decision, and says when its expiry passed', () => {
    expect(warrantyHeadline(result([]), '2026-12-14').label).toBe('No warranty decision on the shop PC');
    expect(warrantyHeadline(result([{ warrantyStatus: 'UNKNOWN' }, { warrantyStatus: 'UNDER_WARRANTY', warrantyExpiresAt: '2027-01-01T00:00:00.000Z' }]), '2026-12-14'))
      .toMatchObject({ label: 'Under warranty', tone: 'success' });
    expect(warrantyHeadline(result([{ warrantyStatus: 'UNDER_WARRANTY', warrantyExpiresAt: '2026-12-01' }]), '2026-12-14').label).toBe('Warranty expired');
    expect(warrantyHeadline(result([{ warrantyStatus: 'NO_WARRANTY' }]), '2026-12-14').label).toBe('Out of warranty');
  });
});
