import { describe, expect, it } from 'vitest';
import { canChoosePaymentDate, datedPaymentForm } from './payment-model';
import { buildPaymentPayload } from './payloads';
import type { PaymentForm } from './contracts';

const form = { targetType: 'DEBT', targetId: 'debt', amount: '10', paymentDate: '2027-01-08', paymentMethod: 'CASH', reference: '', notes: '' } as PaymentForm;

describe('payment date on the phone', () => {
  it('lets only an admin choose the date; staff see it dated today on the shop PC', () => {
    expect(canChoosePaymentDate('ADMIN')).toBe(true);
    for (const role of ['EMPLOYEE', 'MANAGER', 'ACCOUNTANT', undefined]) expect(canChoosePaymentDate(role)).toBe(false);
  });
  it("sends a staff payment as today's, even from an older draft, and keeps an admin's date", () => {
    expect(buildPaymentPayload(datedPaymentForm(form, 'EMPLOYEE', '2027-01-10'), 'k').paymentDate).toBe('2027-01-10');
    expect(buildPaymentPayload(datedPaymentForm(form, 'ADMIN', '2027-01-10'), 'k').paymentDate).toBe('2027-01-08');
  });
});
