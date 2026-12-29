import { describe, expect, it } from 'vitest';
import {
  approvalsBadge, approvalsInbox, approvePayload, canReverse, canStartReturn, createReturnPayload, filterCounts, filterList, mayApprove, pickScan,
  pickedUnits, rejectReturnPayload, remaining, returnAnswer, returnAnswerText, returnList, reversePayload, setCondition, setNote, setQuantity,
  type ReturnRecord, type ReturnRequestRecord, type ReturnableOrder,
} from './return-model';

const order: ReturnableOrder = { id: 'so-1', orderNumber: 'SO-1', fulfillmentStatus: 'DELIVERED', currency: 'USD', items: [
  { id: 'i-1', productNameSnapshot: 'Washer', skuSnapshot: 'HC-1', quantity: 3, returnedQuantity: 1, remainingReturnableQuantity: 2, product: { id: 'p-1', name: 'Washer', barcode: '123456' } },
  { id: 'i-2', productNameSnapshot: 'Kettle', quantity: 1, returnedQuantity: 1, remainingReturnableQuantity: 0, product: { id: 'p-2', name: 'Kettle', barcode: '999999' } },
] };
const posted = (over: Partial<ReturnRecord> = {}): ReturnRecord => ({ id: 'r-1', branchId: 'b', returnNumber: 'RET-1', status: 'POSTED', salesOrder: { id: 'so-1', orderNumber: 'SO-1' },
  customer: { id: 'c', name: 'Hadi', phone: '1' }, returnDate: '2027-01-02', processedAt: '2027-01-02T10:00:00Z', processedByName: 'Rami', processedByRole: 'ACCOUNTANT', reason: 'Faulty',
  currency: 'USD', totalIncVat: '10.00', refundMethod: 'CASH_OUT', refundableAmount: '10.00', receivableReliefAmount: '0.00', cashRefund: { amount: '10.00', currency: 'USD' }, storeCredit: null,
  deliveryReturned: false, reviewStatus: 'NOT_REQUIRED', reviewedByName: null, reviewedAt: null, windowOverride: false, windowOverrideReason: null, reversal: null, reversesReturn: null, lines: [], ...over });
const request = (over: Partial<ReturnRequestRecord> = {}): ReturnRequestRecord => ({ id: 'q-1', branchId: 'b', requestedById: 'u', status: 'PENDING', salesOrder: { id: 'so-2', orderNumber: 'SO-2' },
  customer: null, lines: [], refundMethod: 'CASH_OUT', reason: 'Faulty', approvalReasons: ['EMPLOYEE'], approvalMessages: ['An employee return needs an admin'], windowExpired: false, currency: 'USD',
  totalIncVat: '5.00', requestedByName: 'Sam', requestedByRole: 'EMPLOYEE', requestedAt: '2027-01-03T10:00:00Z', decidedByName: null, decidedAt: null, decisionReason: null, salesReturn: null, ...over });

describe('starting a return', () => {
  it('uses the PC count of what can still come back, and offers a return only while something can', () => {
    expect(remaining(order.items[0]!)).toBe(2);
    expect(remaining({ id: 'x', productNameSnapshot: 'x', quantity: 4, returnedQuantity: 1 })).toBe(3);
    expect(canStartReturn(order)).toBe(true);
    expect(canStartReturn({ ...order, items: [order.items[1]!] })).toBe(false);
    expect(canStartReturn({ ...order, fulfillmentStatus: 'PENDING' })).toBe(false);
  });

  it('adds one unit per scan up to what can be returned, and says when a code is not on the sale', () => {
    let result = pickScan(order, {}, '123456');
    result = pickScan(order, result.picks, 'hc-1');
    expect(result.picks['i-1']!.quantity).toBe(2);
    result = pickScan(order, result.picks, '123456');
    expect(result.picks['i-1']!.quantity).toBe(2);
    expect(result.message).toContain('nothing more');
    expect(pickScan(order, {}, '000000').message).toBe('Not on this sale');
  });

  it('keeps quantities inside the limit and drops a line at zero', () => {
    let picks = setQuantity(order, {}, 'i-1', 9);
    expect(picks['i-1']!.quantity).toBe(2);
    picks = setCondition(setNote(picks, 'i-1', 'dented'), 'i-1', 'DAMAGED');
    expect(picks['i-1']).toEqual({ quantity: 2, condition: 'DAMAGED', note: 'dented' });
    expect(pickedUnits(picks)).toBe(2);
    expect(setQuantity(order, picks, 'i-1', 0)).toEqual({});
    expect(setQuantity(order, {}, 'i-2', 1)).toEqual({});
  });

  it('shapes the request with no date, no box, no password, and refuses an unfinished form', () => {
    const picks = setNote(setQuantity(order, {}, 'i-1', 1), 'i-1', ' dented ');
    expect(createReturnPayload({ order, picks, refundMethod: 'CASH_OUT', reason: ' Changed mind ' })).toEqual({
      salesOrderId: 'so-1', refundMethod: 'CASH_OUT', reason: 'Changed mind', items: [{ salesOrderItemId: 'i-1', quantity: 1, stockDisposition: 'SELLABLE', conditionNote: 'dented' }] });
    expect(() => createReturnPayload({ order, picks: {}, refundMethod: 'CASH_OUT', reason: 'Changed mind' })).toThrow('Choose what');
    expect(() => createReturnPayload({ order, picks, refundMethod: null, reason: 'Changed mind' })).toThrow('how the customer');
    expect(createReturnPayload({ order, picks, refundMethod: 'NONE', reason: ' ' })).not.toHaveProperty('reason');
    expect(createReturnPayload({ order, picks, refundMethod: 'NONE', reason: '' })).not.toHaveProperty('overrideReturnWindow');
    expect(createReturnPayload({ order, picks, refundMethod: 'NONE', reason: '', allowLate: true })).toMatchObject({ overrideReturnWindow: true });
    expect(() => createReturnPayload({ order, picks: { 'i-1': { quantity: 3, condition: 'SELLABLE', note: '' } }, refundMethod: 'NONE', reason: 'Changed mind' })).toThrow('1 to 2');
  });
});

describe("the PC's answer", () => {
  it('reads posted and needs-approval answers, with the PC reasons', () => {
    expect(returnAnswerText(returnAnswer(JSON.stringify({ outcome: 'POSTED', returnNumber: 'RET-7' }))!)).toBe('Return RET-7 posted');
    expect(returnAnswerText(returnAnswer(JSON.stringify({ outcome: 'REQUESTED', approvalMessages: ['Past the return window', 'Over the daily limit'] }))!)).toBe('Needs approval: Past the return window; Over the daily limit');
    expect(returnAnswerText(returnAnswer(JSON.stringify({ outcome: 'REQUESTED' }))!)).toBe('Needs approval from an admin');
    expect(returnAnswer('not json')).toBeNull();
    expect(returnAnswer(JSON.stringify({ id: 'x' }))).toBeNull();
    expect(returnAnswer(null)).toBeNull();
  });
});

describe('who may approve', () => {
  it('trusts the pairing role or the real PC role, never an accountant or employee', () => {
    expect(mayApprove('ADMIN', null)).toBe(true);
    expect(mayApprove('EMPLOYEE', 'ADMIN')).toBe(true);
    expect(mayApprove('EMPLOYEE', 'ACCOUNTANT')).toBe(false);
    expect(mayApprove('EMPLOYEE', undefined)).toBe(false);
  });
});

describe('lists and the approvals inbox', () => {
  const returns = [posted(), posted({ id: 'r-2', returnNumber: 'RET-2', reviewStatus: 'PENDING_REVIEW', processedAt: '2027-01-04T10:00:00Z' }),
    posted({ id: 'r-3', returnNumber: 'RET-3', status: 'REVERSED', reversal: { id: 'r-4', returnNumber: 'RET-4' } })];
  const requests = [request(), request({ id: 'q-2', status: 'REJECTED', salesOrder: { id: 'so-3', orderNumber: 'SO-3' }, requestedAt: '2027-01-02T00:00:00Z' }),
    request({ id: 'q-3', status: 'APPROVED', salesOrder: { id: 'so-4', orderNumber: 'SO-4' }, salesReturn: { id: 'r-1', returnNumber: 'RET-1' } })];

  it('lists newest first, shows a posted request once, and filters by status', () => {
    const list = returnList(returns, [...requests, request()]);
    expect(list.map((item) => item.key)).toEqual(['return:r-2', 'request:q-1', 'return:r-3', 'return:r-1', 'request:q-2']);
    expect(filterList(list, 'waiting').map((item) => item.key)).toEqual(['return:r-2', 'request:q-1']);
    expect(filterList(list, 'rejected').map((item) => item.key)).toEqual(['request:q-2']);
    expect(filterList(list, 'reversed').map((item) => item.key)).toEqual(['return:r-3']);
    expect(filterCounts(list)).toEqual({ waiting: 2, posted: 1, rejected: 1, reversed: 1, all: 5 });
    expect(list.find((item) => item.key === 'request:q-1')).toMatchObject({ label: 'Needs approval', tone: 'warning' });
  });

  it('puts late requests and returns waiting for review in the inbox, oldest first, and counts them with handovers for the badge', () => {
    const inbox = approvalsInbox(requests, returns);
    expect(inbox.pending.map((row) => row.id)).toEqual(['q-1']);
    expect(inbox.review.map((row) => row.id)).toEqual(['r-2']);
    expect(approvalsBadge(inbox, 3)).toBe(5);
  });

  it('only a posted, not yet reversed return can be reversed', () => {
    expect(canReverse(posted())).toBe(true);
    expect(canReverse(returns[2]!)).toBe(false);
    expect(canReverse(posted({ status: 'REVERSAL' }))).toBe(false);
  });
});

describe('admin decisions', () => {
  it('needs no reason or note, and overrides the window only when the admin says so', () => {
    expect(rejectReturnPayload({ id: 'q' }, '  ')).toEqual({ decision: 'reject', requestId: 'q' });
    expect(rejectReturnPayload({ id: 'q' }, ' Used and dirty ')).toEqual({ decision: 'reject', requestId: 'q', reason: 'Used and dirty' });
    expect(approvePayload({ id: 'q' }, '', '')).toEqual({ decision: 'approve', requestId: 'q' });
    expect(approvePayload({ id: 'q' }, 'Known customer', 'Faulty from new', true)).toEqual({ decision: 'approve', requestId: 'q', reason: 'Known customer', overrideReturnWindow: true, windowOverrideReason: 'Faulty from new' });
    expect(approvePayload({ id: 'q' }, '', '', true)).toEqual({ decision: 'approve', requestId: 'q', overrideReturnWindow: true });
    expect(approvePayload({ id: 'q' }, '', 'Faulty from new', false)).toEqual({ decision: 'approve', requestId: 'q' });
    expect(approvePayload({ id: 'q' }, 'ok', '')).toEqual({ decision: 'approve', requestId: 'q', reason: 'ok' });
  });

  it('asks what became of the cash when a cash refund is reversed', () => {
    const withCash = posted();
    expect(() => reversePayload(withCash, { reason: 'Wrong sale', recovered: null, note: '' })).toThrow('recovered');
    expect(reversePayload(withCash, { reason: 'Wrong sale', recovered: true, note: '' })).toEqual({ salesReturnId: 'r-1', reason: 'Wrong sale', cashRefundRecovered: true });
    expect(reversePayload(withCash, { reason: '', recovered: false, note: ' ' })).toEqual({ salesReturnId: 'r-1', cashRefundRecovered: false });
    expect(reversePayload(withCash, { reason: 'Wrong sale', recovered: false, note: 'Rami holds it' })).toEqual({ salesReturnId: 'r-1', reason: 'Wrong sale', cashRefundRecovered: false, cashRefundNote: 'Rami holds it' });
    expect(reversePayload(posted({ cashRefund: null }), { reason: 'Wrong sale', recovered: null, note: '' })).toEqual({ salesReturnId: 'r-1', reason: 'Wrong sale' });
    expect(reversePayload(withCash, { reason: '', recovered: true, note: '' })).toEqual({ salesReturnId: 'r-1', cashRefundRecovered: true });
  });
});
