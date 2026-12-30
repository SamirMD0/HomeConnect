import { describe, expect, it } from 'vitest';
import { editForm, editProblems, editableFields, statusForm, statusPayload, statusProblems, updatePayload } from './repair-answers';
import type { JobStatus, ServiceJobRecord } from './repair-model';

const today = '2026-12-14';
const job = (over: Partial<ServiceJobRecord> = {}): ServiceJobRecord => ({
  id: 'j1', branchId: 'b', jobNumber: 'SJ-1', customer: { id: 'c', name: 'Rami', phone: '03123456' },
  product: { id: 'p', name: 'Washer', model: 'W1', brand: 'LG', barcode: '123' }, manualProduct: null, quantity: 2, repairBy: null, supplier: null, serialNumber: 'SN9',
  issueDescription: 'No spin', accessoriesReceived: null, requestType: 'WORKSHOP_DROP_OFF', requestedPartName: null, routingDecision: null,
  companyName: null, status: 'RECEIVED', warrantyStatus: 'UNKNOWN', warrantyProvider: null, warrantyExpiresAt: null, estimatedPrice: null,
  finalPrice: null, currency: 'USD', notes: null, serviceCreatedDate: '2026-12-01', homeVisitScheduledDate: null, sentToCompanyDate: null,
  receivedFromCompanyDate: null, returnedToCustomerDate: null, createdByName: 'Staff', createdAt: '', updatedAt: '', closedAt: null,
  cancelledReason: null, photos: { intake: 0, delivery: 0 }, lastChange: null, ...over,
});
const form = (target: JobStatus, over = {}, from = job()) => ({ ...statusForm(from, target, today), ...over });
const send = (target: JobStatus, over = {}, from = job(), role = 'EMPLOYEE') => statusPayload(from, form(target, over, from), role, today);

describe('what a new status asks', () => {
  it('asks which admin takes a workshop repair', () => {
    expect(statusProblems(job(), form('IN_WORKSHOP_REPAIR'), 'EMPLOYEE', today).repairer).toMatch(/admin/);
    expect(send('IN_WORKSHOP_REPAIR', { repairerId: 'a1' })).toEqual({ serviceJobId: 'j1', fromStatus: 'RECEIVED', status: 'IN_WORKSHOP_REPAIR', repairById: 'a1' });
  });
  it('asks whether it is under warranty, then which supplier covers it', () => {
    expect(() => send('SENT_TO_COMPANY')).toThrow(/under warranty/);
    expect(() => send('SENT_TO_COMPANY', { warranty: 'UNDER_WARRANTY' })).toThrow(/supplier/);
    expect(send('SENT_TO_COMPANY', { warranty: 'UNDER_WARRANTY', supplier: { id: 's1', name: 'LG Lebanon' }, cost: '40' }))
      .toEqual({ serviceJobId: 'j1', fromStatus: 'RECEIVED', status: 'SENT_TO_COMPANY', warrantyStatus: 'UNDER_WARRANTY', supplierId: 's1' });
    expect(send('COMPANY_HOME_MAINTENANCE', { warranty: 'UNDER_WARRANTY', otherName: ' Other ' })).toMatchObject({ companyName: 'Other' });
  });
  it('asks what a paid repair costs, and takes "not known yet"', () => {
    expect(() => send('SENT_TO_COMPANY', { warranty: 'NO_WARRANTY', cost: 'abc' })).toThrow(/amount/);
    expect(send('SENT_TO_COMPANY', { warranty: 'NO_WARRANTY', cost: '1,025.5' })).toMatchObject({ warrantyStatus: 'NO_WARRANTY', estimatedPrice: '1025.5' });
    expect(send('SENT_TO_COMPANY', { warranty: 'NO_WARRANTY' })).not.toHaveProperty('estimatedPrice');
  });
  it('leaves a price already given to the admins', () => {
    const priced = job({ warrantyStatus: 'NO_WARRANTY', estimatedPrice: '40.00' });
    expect(send('SENT_TO_COMPANY', { cost: '50' }, priced)).not.toHaveProperty('estimatedPrice');
    expect(send('SENT_TO_COMPANY', { cost: '50' }, priced, 'ADMIN')).toMatchObject({ estimatedPrice: '50' });
  });
  it('sends another day only, and refuses one out of order', () => {
    const back = job({ status: 'SENT_TO_COMPANY', sentToCompanyDate: '2026-12-05' });
    expect(send('READY_FOR_PICKUP', {}, back)).not.toHaveProperty('date');
    expect(send('READY_FOR_PICKUP', { date: '2026-12-10' }, back)).toMatchObject({ date: '2026-12-10' });
    expect(() => send('READY_FOR_PICKUP', { date: '2026-12-04' }, back)).toThrow(/before/);
    expect(() => send('READY_FOR_PICKUP', { date: '2026-12-15' }, back)).toThrow(/future/);
    expect(send('WAITING_FOR_PART')).toEqual({ serviceJobId: 'j1', fromStatus: 'RECEIVED', status: 'WAITING_FOR_PART' });
  });
  it('returns a product to its company with a debit note: an admin, a real supplier and an amount', () => {
    const supplier = { id: 's1', name: 'LG Lebanon' };
    expect(() => send('RETURNED_TO_COMPANY', { supplier, credit: '40' })).toThrow(/new status/);
    expect(() => send('RETURNED_TO_COMPANY', { credit: '40', otherName: 'Typed' }, job(), 'ADMIN')).toThrow(/supplier/);
    for (const credit of ['', '0', 'abc']) expect(() => send('RETURNED_TO_COMPANY', { supplier, credit }, job(), 'ADMIN')).toThrow(/amount/);
    expect(send('RETURNED_TO_COMPANY', { supplier, credit: '1,040.5' }, job(), 'ADMIN'))
      .toEqual({ serviceJobId: 'j1', fromStatus: 'RECEIVED', status: 'RETURNED_TO_COMPANY', supplierId: 's1', returnAmount: '1040.5' });
  });
  it('asks for no second debit note while the first one stands', () => {
    const noted = (status: string) => job({ supplier: { id: 's1', name: 'LG Lebanon' }, returnNote: { amount: '40.00', currency: 'USD', status } });
    expect(send('RETURNED_TO_COMPANY', {}, noted('ACTIVE'), 'ADMIN')).toEqual({ serviceJobId: 'j1', fromStatus: 'RECEIVED', status: 'RETURNED_TO_COMPANY' });
    expect(() => send('RETURNED_TO_COMPANY', {}, noted('REMOVED'), 'ADMIN')).toThrow(/amount/);
  });
  it('refuses a status this user may not choose', () => {
    expect(() => send('DELIVERED_TO_CUSTOMER', {}, job({ status: 'WAITING_FOR_PART' }))).toThrow(/new status/);
    expect(send('DELIVERED_TO_CUSTOMER', {}, job({ status: 'READY_FOR_PICKUP' }))).toEqual({ serviceJobId: 'j1', fromStatus: 'READY_FOR_PICKUP', status: 'DELIVERED_TO_CUSTOMER' });
  });
});

describe('editing a repair', () => {
  const edit = (over: object, role = 'ADMIN', from = job()) => updatePayload(from, editForm(from), { ...editForm(from), ...over }, role, today);
  it('sends only what changed, with what the phone saw there', () => {
    expect(edit({ quantity: '3', notes: ' Called ' })).toEqual({ serviceJobId: 'j1', quantity: 3, notes: 'Called', was: { quantity: 2, notes: null } });
    expect(edit({ estimatedPrice: '' }, 'ADMIN', job({ estimatedPrice: '40.00' }))).toEqual({ serviceJobId: 'j1', estimatedPrice: null, was: { estimatedPrice: '40.00' } });
    expect(() => edit({ estimatedPrice: '40' }, 'ADMIN', job({ estimatedPrice: '40.00' }))).toThrow(/Nothing changed/);
  });
  it('gives staff the fields the PC takes from them', () => {
    expect(editableFields('EMPLOYEE')).toEqual(['quantity', 'serialNumber', 'accessoriesReceived', 'requestedPartName', 'notes']);
    expect(() => edit({ estimatedPrice: '40', repairById: 'a1' }, 'EMPLOYEE')).toThrow(/Nothing changed/);
  });
  it('says what is wrong beside its field', () => {
    const wrong = (over: object, from = job()) => editProblems(from, { ...editForm(from), ...over }, 'ADMIN', today);
    expect(wrong({ quantity: '0' })).toEqual({ quantity: expect.any(String) });
    expect(wrong({ quantity: '1.5', finalPrice: 'x', routingDecision: 'COMPANY' })).toEqual({ quantity: expect.any(String), finalPrice: expect.any(String), companyName: expect.any(String) });
    expect(wrong({ sentToCompanyDate: '2026-12-10', receivedFromCompanyDate: '2026-12-09' })).toEqual({ receivedFromCompanyDate: expect.stringMatching(/before/) });
    expect(wrong({}, job({ requestType: 'PART_REPLACEMENT' }))).toEqual({ requestedPartName: expect.any(String) });
  });
  it('reads a job of an older PC as one unit', () => {
    expect(editForm(job({ quantity: undefined })).quantity).toBe('1');
  });
});
