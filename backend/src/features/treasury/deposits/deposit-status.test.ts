import { Decimal } from '@prisma/client/runtime/library';
import { expect, it } from 'vitest';
import { depositStatus, oldPrepaidStatus } from './deposit-status';

const d = (value: string) => new Decimal(value);
const status = (received: string, usedDelivered: string, refunded: string, voided = false) => {
  const result = depositStatus({ received: d(received), usedDelivered: d(usedDelivered), refunded: d(refunded), voided });
  return [result.status, result.refundable.toFixed(2)];
};

it.each([
  [['200', '0', '0'], ['HELD', '200.00']],
  [['80', '50', '0'], ['PARTLY_USED', '30.00']],
  [['150', '150', '0'], ['USED', '0.00']],
  [['50', '0', '50'], ['REFUNDED', '0.00']],
  [['80', '50', '30'], ['REFUNDED', '0.00']],
])('%j -> %j', ([received, used, refunded], expected) => expect(status(received, used, refunded)).toEqual(expected));

it('is void when its receipt was voided or its cheque bounced', () => expect(status('30', '0', '0', true)).toEqual(['VOIDED', '0.00']));

it('names each old prepaid state', () => {
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: false, paid: d('100') })).toBe('HELD');
  expect(oldPrepaidStatus({ status: 'DELIVERED', cancelled: false, paid: d('100') })).toBe('USED');
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: true, paid: d('100') })).toBe('REFUND_NOT_RECORDED');
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: true, paid: d('0') })).toBe('VOIDED');
});
