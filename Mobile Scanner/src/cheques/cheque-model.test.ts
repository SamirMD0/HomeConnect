import { describe, expect, it } from 'vitest';
import {
  addDays, boxesByKind, buildChequeReceivePayload, chequeDecisionPayload, chequeDecisions, chequePhotoPayload, chequeStatus, depositBoxes,
  dueCounts, filterCheques, type ChequeRecord, type TakeChequeForm,
} from './cheque-model';

const today = '2027-01-10';
const cheque = (id: string, dueDate: string, status: ChequeRecord['status'] = 'ON_HAND', extra: Partial<ChequeRecord> = {}): ChequeRecord => ({
  id, branchId: 'b', branchName: 'Main', direction: 'IN', number: id, bankName: 'Bank', partyName: 'Drawer', issueDate: today, dueDate,
  amount: '100.00', currency: 'USD', status, customer: null, supplier: null, paymentId: null, bankBoxId: null,
  photos: { front: false, back: false }, createdByName: 'Staff', createdAt: `${today}T08:00:00Z`, lastChange: null, ...extra,
});
const form = (patch: Partial<TakeChequeForm> = {}): TakeChequeForm => ({
  bankName: ' Bank ', number: ' 123 ', dueDate: '2027-02-01', amount: '1,250.5', currency: 'USD', drawer: '',
  target: { target: 'DEBT', targetId: 'debt' }, note: '', ...patch,
});

describe('cheque wallet', () => {
  const cheques = [
    cheque('late', '2027-01-05'), cheque('today', today), cheque('edge', '2027-01-17'), cheque('later', '2027-01-18'),
    cheque('cleared-late', '2027-01-01', 'CLEARED'), cheque('deposited', '2027-01-12', 'DEPOSITED'),
  ];
  it('filters open cheques by due date, the PC register windows', () => {
    expect(filterCheques(cheques, 'overdue', today).map((row) => row.id)).toEqual(['late']);
    expect(filterCheques(cheques, 'week', today).map((row) => row.id)).toEqual(['today', 'deposited', 'edge']);
    expect(filterCheques(cheques, 'later', today).map((row) => row.id)).toEqual(['later']);
    expect(filterCheques(cheques, 'all', today)).toHaveLength(6);
    expect(dueCounts(cheques, today)).toEqual({ overdue: 1, week: 3, later: 1, all: 6 });
  });
  it('does day maths across month ends', () => {
    expect(addDays('2027-01-28', 7)).toBe('2027-02-04');
  });
  it('labels every status', () => {
    expect(chequeStatus('BOUNCED')).toEqual({ label: 'Bounced', tone: 'danger' });
    expect(chequeStatus('ON_HAND').label).toBe('On hand');
  });
});

describe('admin decisions', () => {
  it('offers only what the PC allows for each status, and nothing for written cheques', () => {
    expect(chequeDecisions(cheque('a', today))).toEqual(['deposit', 'bounce']);
    expect(chequeDecisions(cheque('a', today, 'DEPOSITED'))).toEqual(['clear', 'bounce']);
    expect(chequeDecisions(cheque('a', today, 'CLEARED'))).toEqual([]);
    expect(chequeDecisions(cheque('a', today, 'ISSUED', { direction: 'OUT' }))).toEqual([]);
  });
  it('shapes the worker payloads, asks for the box and needs no reason', () => {
    expect(chequeDecisionPayload('deposit', 'c', { bankBoxId: 'bank' })).toEqual({ type: 'cheque.deposit', payload: { chequeId: 'c', bankBoxId: 'bank' } });
    expect(chequeDecisionPayload('clear', 'c', {})).toEqual({ type: 'cheque.clear', payload: { chequeId: 'c' } });
    expect(chequeDecisionPayload('bounce', 'c', { reason: ' No funds ' })).toEqual({ type: 'cheque.bounce', payload: { chequeId: 'c', reason: 'No funds' } });
    expect(() => chequeDecisionPayload('deposit', 'c', {})).toThrow(/bank box/);
    expect(chequeDecisionPayload('bounce', 'c', { reason: '  ' })).toEqual({ type: 'cheque.bounce', payload: { chequeId: 'c' } });
  });
  it('deposits only into an active bank box of the branch and currency', () => {
    const box = (id: string, extra: object) => ({ id, branchId: 'b', name: id, currency: 'USD' as const, kind: 'BANK', ownerUserId: null, isActive: true, keepers: [], ...extra });
    const boxes = [box('z-bank', {}), box('a-bank', {}), box('cash', { kind: 'BRANCH_CASH' }), box('lbp', { currency: 'LBP' }), box('closed', { isActive: false }), box('other', { branchId: 'x' })];
    expect(depositBoxes(boxes, { branchId: 'b', currency: 'USD' }).map((row) => row.id)).toEqual(['a-bank', 'z-bank']);
  });
});

describe('taking a cheque', () => {
  const context = { customerId: 'cust', customerName: 'Rami', today };
  it('builds the cheque.receive payload with the customer as drawer by default', () => {
    expect(buildChequeReceivePayload(form(), context)).toEqual({
      target: 'DEBT', targetId: 'debt', customerId: 'cust', amount: '1250.5', currency: 'USD',
      cheque: { number: '123', bankName: 'Bank', partyName: 'Rami', issueDate: today, dueDate: '2027-02-01' },
    });
  });
  it('keeps the invoice when a deposit is paid by cheque', () => {
    expect(buildChequeReceivePayload(form({ target: { target: 'ADVANCE', salesOrderId: 'order' } }), context)).toMatchObject({ target: 'ADVANCE', salesOrderId: 'order' });
    expect(buildChequeReceivePayload(form({ target: { target: 'ADVANCE' } }), context)).not.toHaveProperty('salesOrderId');
  });
  it('keeps it as a deposit, and never issues after the due date', () => {
    const payload = buildChequeReceivePayload(form({ target: { target: 'ADVANCE' }, dueDate: '2027-01-02', drawer: 'Company', note: ' n ' }), context);
    expect(payload).toMatchObject({ target: 'ADVANCE', note: 'n', cheque: { partyName: 'Company', issueDate: '2027-01-02', dueDate: '2027-01-02' } });
    expect(payload).not.toHaveProperty('targetId');
  });
  it('refuses a missing target, bank, number, date or amount', () => {
    expect(() => buildChequeReceivePayload(form({ target: null }), context)).toThrow(/what the cheque pays/);
    expect(() => buildChequeReceivePayload(form({ bankName: ' ' }), context)).toThrow(/bank/);
    expect(() => buildChequeReceivePayload(form({ number: '' }), context)).toThrow(/number/);
    expect(() => buildChequeReceivePayload(form({ dueDate: '' }), context)).toThrow(/due date/);
    expect(() => buildChequeReceivePayload(form({ amount: '0' }), context)).toThrow(/amount/);
  });
  it('names the parent action and the side on each photo', () => {
    expect(chequePhotoPayload('action', 'back')).toEqual({ chequeActionId: 'action', side: 'back' });
  });
});

describe('owner boxes', () => {
  it('lists active boxes, cash first', () => {
    const box = (id: string, kind: string, isActive = true) => ({ id, name: id, kind, currency: 'USD' as const, isActive, balance: '1', reservedAmount: '0', spendableBalance: '1', notCountedYet: false, ownerName: null });
    expect(boxesByKind([box('bank', 'BANK'), box('cash', 'BRANCH_CASH'), box('off', 'BRANCH_CASH', false), box('custody', 'CUSTODY')]).map((row) => row.id))
      .toEqual(['cash', 'bank', 'custody']);
  });
});

describe('a repeated cheque number', () => {
  const context = { customerId: 'c', customerName: 'Rami', today };
  it('is allowed only when the box is ticked', () => {
    expect(buildChequeReceivePayload(form(), context).cheque).not.toHaveProperty('allowDuplicate');
    expect(buildChequeReceivePayload(form({ allowDuplicate: false }), context).cheque).not.toHaveProperty('allowDuplicate');
    expect(buildChequeReceivePayload(form({ allowDuplicate: true }), context).cheque).toMatchObject({ number: '123', allowDuplicate: true });
  });
});
