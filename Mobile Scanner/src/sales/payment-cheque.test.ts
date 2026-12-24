import { describe, expect, it } from 'vitest';
import { methodLabels, takeChequeRoute } from './payment-model';
import { buildPaymentPayload } from './payloads';
import { chequeTargetParam } from '../cheques/cheque-model';
import type { PaymentForm } from './contracts';

const form: PaymentForm = {
  targetType: 'DEBT', targetId: 'debt', amount: '10', paymentDate: '2027-01-10', paymentMethod: 'CASH', reference: '', notes: '',
} as PaymentForm;

describe('cheques on the Payment screen', () => {
  it('no longer offers Check as a payment method', () => {
    expect(methodLabels.map(([value]) => value)).toEqual(['CASH', 'CARD', 'BANK_TRANSFER', 'OTHER']);
  });
  it('refuses an older draft still set to CHECK, which the PC would refuse without cheque details', () => {
    expect(() => buildPaymentPayload({ ...form, paymentMethod: 'CHECK' }, 'key')).toThrow(/Take a cheque/);
    expect(buildPaymentPayload(form, 'key').paymentMethod).toBe('CASH');
  });
  it('links to Take a cheque for the same customer, and the same debt or plan when one is chosen', () => {
    expect(takeChequeRoute('cust', form)).toEqual({ pathname: '/(tabs)/sell/customer/[id]/cheque', params: { id: 'cust', targetType: 'DEBT', targetId: 'debt' } });
    expect(takeChequeRoute('cust', { ...form, targetType: 'INSTALLMENT_PLAN', targetId: 'plan' }).params).toEqual({ id: 'cust', targetType: 'INSTALLMENT_PLAN', targetId: 'plan' });
    expect(takeChequeRoute('cust', { ...form, targetId: '' }).params).toEqual({ id: 'cust' });
  });
  it('preselects that target on Take a cheque, ignoring anything else', () => {
    expect(chequeTargetParam('DEBT', 'debt')).toEqual({ target: 'DEBT', targetId: 'debt' });
    expect(chequeTargetParam('INSTALLMENT_PLAN', 'plan')).toEqual({ target: 'INSTALLMENT_PLAN', targetId: 'plan' });
    expect(chequeTargetParam('ADVANCE', 'order')).toEqual({ target: 'ADVANCE', salesOrderId: 'order' });
    expect(chequeTargetParam('ADVANCE', undefined)).toEqual({ target: 'ADVANCE' });
    expect(chequeTargetParam('OTHER', 'x')).toBeNull();
    expect(chequeTargetParam('DEBT', undefined)).toBeNull();
  });
});
