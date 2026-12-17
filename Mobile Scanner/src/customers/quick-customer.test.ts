import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { actionMessage, saveAction, type OutboxRow } from '../offline/outbox';
import { can } from '../permissions/can';
import { buildCreateJobPayload, emptyJobForm } from '../repairs/repair-model';
import { buildPhoneSalePayload, emptySale, phoneSaleProblems, type PhoneSale } from '../sales/new-sale-phone';
import {
  appliedCustomer, customerAnswerText, customerRef, emptyQuickCustomer, phoneMatch, queuedMatch, quickCustomerPayload,
} from './quick-customer';

const mocks = vi.hoisted(() => ({ enqueue: vi.fn(), outbox: vi.fn(), list: vi.fn(), create: vi.fn() }));
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: mocks.enqueue, listOwnOutbox: mocks.outbox }));
vi.mock('../api/customers-api', () => ({ listCustomers: mocks.list }));
vi.mock('../api/sales-write-api', () => ({ createCustomer: mocks.create }));
import { findByPhone, saveQuickCustomer } from './quick-customer-actions';

const branchId = 'b1';
const actionId = '11111111-1111-4111-8111-111111111111';
const customerId = '22222222-2222-4222-8222-222222222222';
const form = (patch: Partial<ReturnType<typeof emptyQuickCustomer>>) => ({ ...emptyQuickCustomer(), ...patch });
const row = (patch: Partial<OutboxRow>): OutboxRow => ({
  id: actionId, owner: 'phone:u', submission_key: 'k', type: 'customer.create', branch_id: branchId, payload: JSON.stringify({ name: 'Rami', phone: '03 123 456' }),
  photo_path: null, photo_mime: null, photo_size: null, local_status: 'queued', result: null, created_at: '', updated_at: '', attempts: 0, last_error: null,
  summary: '', next_attempt_at: 0, archived: 0, ...patch,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ items: [], nextPage: undefined });
  mocks.outbox.mockResolvedValue([]);
  mocks.enqueue.mockImplementation(async () => ({ id: actionId }));
});

describe('quick customer form', () => {
  it('builds the payload the PC and the worker accept, trimmed, empty fields left out', () => {
    expect(quickCustomerPayload(form({ name: '  Rami Haddad ', phone: ' 03 123 456 ' }))).toEqual({ name: 'Rami Haddad', phone: '03 123 456' });
    expect(quickCustomerPayload(form({ name: 'Rami', phone: '03123456', address: ' Tripoli ', notes: 'VIP' })))
      .toEqual({ name: 'Rami', phone: '03123456', address: 'Tripoli', notes: 'VIP' });
  });
  it.each([
    [{ name: 'R', phone: '03123456' }, 'name'],
    [{ name: 'Rami', phone: '0312' }, 'phone number'],
    [{ name: 'Rami', phone: 'tel-1234' }, 'at least 5 digits'],
    [{ name: 'Rami <b>', phone: '03123456' }, '< and >'],
    [{ name: 'Rami', phone: '03123456', address: 'x'.repeat(256) }, 'address'],
  ])('refuses %j', (fields, message) => {
    expect(() => quickCustomerPayload(form(fields))).toThrow(message);
  });
  it('lets every staff role add a customer (owner rule, 2026-12-17)', () => {
    for (const role of ['ADMIN', 'EMPLOYEE', 'ACCOUNTANT']) expect(can('customers.create', { role })).toBe(true);
    expect(can('customers.create', { role: 'UNKNOWN' })).toBe(false);
  });
});

describe('same phone, same customer', () => {
  const candidates = [
    { id: 'old-inactive', name: 'Old', phone: '03-123-456', branchId, isActive: false },
    { id: 'other-branch', name: 'Other', phone: '03123456', branchId: 'b2', isActive: true },
    { id: 'rami', name: 'Rami', phone: '03 123 456', branchId, isActive: true },
    { id: 'longer', name: 'Longer', phone: '03 123 4567', branchId, isActive: true },
  ];
  it('matches digits only, in this branch, an active customer first', () => {
    expect(phoneMatch('03123456', candidates, branchId)?.id).toBe('rami');
    expect(phoneMatch('(03) 123-456', candidates.slice(0, 1), branchId)?.id).toBe('old-inactive');
    expect(phoneMatch('03123456', candidates.slice(1, 2), branchId)).toBeNull();
    expect(phoneMatch('0312', candidates, branchId)).toBeNull();
  });
  it('picks a customer this phone already queued with that number, or what the PC made of it', () => {
    expect(queuedMatch('03-123456', [row({})], branchId)).toEqual({ kind: 'queued', customerActionId: actionId, customerName: 'Rami', phone: '03 123 456', reused: true });
    expect(queuedMatch('03123456', [row({ local_status: 'refused' })], branchId)).toBeNull();
    expect(queuedMatch('03123456', [row({ branch_id: 'b2' })], branchId)).toBeNull();
    expect(queuedMatch('03123456', [row({ type: 'sales_order.new_sale' })], branchId)).toBeNull();
    expect(queuedMatch('03123456', [row({ local_status: 'applied', result: JSON.stringify({ id: customerId, name: 'Rami Haddad', matched: true }) })], branchId))
      .toEqual({ kind: 'existing', customerId, customerName: 'Rami Haddad', matched: true });
  });
  it('tells the user what the PC made of the customer', () => {
    expect(appliedCustomer(JSON.stringify({ id: customerId, name: 'Rami', matched: false }))).toEqual({ id: customerId, name: 'Rami', matched: false });
    expect(appliedCustomer('{}')).toBeNull();
    expect(customerAnswerText(JSON.stringify({ id: customerId, name: 'Rami Haddad', matched: true }))).toBe('Already a customer: Rami Haddad was used');
    expect(actionMessage(row({ local_status: 'applied', result: JSON.stringify({ id: customerId, matched: false }) }))).toBe('Customer added on the PC');
    expect(actionMessage(row({ local_status: 'refused', result: JSON.stringify({ message: 'Name must not contain HTML' }) }))).toBe('Name must not contain HTML');
  });
});

describe('saving the quick add', () => {
  const client = { baseUrl: 'http://pc', token: 't', branchId };
  it('away from the shop: a synced customer with the number is picked, nothing queued', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: customerId, name: 'Rami Haddad', phone: '03 123 456', branchId, isActive: true }], nextPage: undefined });
    expect(await saveQuickCustomer({ cloud: true, client }, form({ name: 'Rami', phone: '03-123-456' }), 'key'))
      .toEqual({ kind: 'existing', customerId, customerName: 'Rami Haddad', matched: true });
    expect(mocks.list).toHaveBeenCalledWith(client, '03123456', 1);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it('away from the shop: one queued with the number on this phone is reused', async () => {
    mocks.outbox.mockResolvedValue([row({ local_status: 'pending' })]);
    expect(await findByPhone({ cloud: true, client }, '03123456')).toMatchObject({ kind: 'queued', customerActionId: actionId });
    expect(await saveQuickCustomer({ cloud: true, client }, form({ name: 'Rami', phone: '03123456' }), 'key')).toMatchObject({ kind: 'queued', reused: true });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it('away from the shop: a new number queues customer.create in the selected branch', async () => {
    const pick = await saveQuickCustomer({ cloud: true, client }, form({ name: 'Nour', phone: '70 111 222', address: 'Mina' }), 'key-1');
    expect(mocks.enqueue).toHaveBeenCalledWith({ type: 'customer.create', submissionKey: 'key-1', branchId, payload: { name: 'Nour', phone: '70 111 222', address: 'Mina' },
      summary: 'New customer · Nour' });
    expect(pick).toEqual({ kind: 'queued', customerActionId: actionId, customerName: 'Nour', phone: '70 111 222' });
  });
  it('on the shop Wi-Fi: the PC creates or matches at once', async () => {
    mocks.create.mockResolvedValue({ id: customerId, name: 'Rami Haddad', matched: true });
    expect(await saveQuickCustomer({ cloud: false, client }, form({ name: 'Rami', phone: '03123456' }), 'key'))
      .toEqual({ kind: 'existing', customerId, customerName: 'Rami Haddad', matched: true });
    expect(mocks.create).toHaveBeenCalledWith(client, { name: 'Rami', phone: '03123456', matchPhone: true });
    expect(mocks.outbox).not.toHaveBeenCalled();
  });
  it('a queued customer is saved as an outbox row the sender keeps', async () => {
    const db = await memoryDb();
    const saved = await saveAction(db, { owner: 'phone:u', submissionKey: 'k', type: 'customer.create', branchId, payload: { name: 'Nour', phone: '70111222' },
      summary: 'New customer · Nour' }, { uuid: () => actionId });
    expect(JSON.parse(saved.payload)).toEqual({ name: 'Nour', phone: '70111222' });
  });
});

describe('a repair or sale for a queued customer', () => {
  it('names the customer action instead of a customer id', () => {
    const job = buildCreateJobPayload({ ...emptyJobForm(), customerActionId: actionId, customerName: 'Nour', deviceName: 'Fridge', issue: 'No cooling' });
    expect(job).toMatchObject({ customerActionId: actionId });
    expect(job).not.toHaveProperty('customerId');
    expect(buildCreateJobPayload({ ...emptyJobForm(), customerId, customerName: 'Rami', deviceName: 'Fridge', issue: 'No cooling' }))
      .not.toHaveProperty('customerActionId');
    expect(() => buildCreateJobPayload({ ...emptyJobForm(), deviceName: 'Fridge', issue: 'No cooling' })).toThrow('Choose the customer.');
    expect(customerRef({ customerId, customerActionId: actionId })).toEqual({ customerId });
  });
  it('a sale counts the queued customer as chosen and sends its action', () => {
    const line: PhoneSale['lines'][number] = { key: 'l', productId: customerId, name: 'Fan', sku: null, quantity: 1, unitPrice: '10', trackStock: false, stockSource: 'HERE', stockBranchId: null };
    const sale: PhoneSale = { ...emptySale('2027-01-04'), mode: 'INVOICE', debtDueDate: '2027-02-01', customerName: 'Nour', customerActionId: actionId,
      lines: [line] };
    expect(phoneSaleProblems(sale, 0, true, {}, branchId)).not.toContain('Choose the customer for the invoice.');
    expect(phoneSaleProblems({ ...sale, customerActionId: null }, 0, true, {}, branchId)).toContain('Choose the customer for the invoice.');
    expect(buildPhoneSalePayload(sale, 'sale-key')).toMatchObject({ customerId: null, customerActionId: actionId });
    expect(buildPhoneSalePayload({ ...sale, customerId, customerActionId: null }, 'sale-key')).not.toHaveProperty('customerActionId');
  });
});
