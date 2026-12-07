import { beforeEach, describe, expect, it } from 'vitest';
import type { OutboxRow } from '../offline/outbox';
import {
  DUPLICATE_PAYMENT_WINDOW_MS,
  findEarlierLanPayment,
  findEarlierSupplierPayment,
  paymentAmount,
  rememberLanPayment,
  resetLanPayments,
} from './duplicate-payment';

const NOW = Date.parse('2026-12-04T14:15:00Z');
const row = (extra: Omit<Partial<OutboxRow>, 'payload'> & { payload?: object } = {}) =>
  ({
    id: 'a',
    type: 'supplier_payment.create',
    archived: 0,
    local_status: 'queued',
    created_at: '2026-12-04T14:13:04Z',
    ...extra,
    payload: JSON.stringify(extra.payload ?? { supplierId: 's1', amount: '120.00', currency: 'USD' }),
  }) as OutboxRow;
const identity = { supplierId: 's1', amount: '120.00', currency: 'USD' };

describe('earlier supplier payment check', () => {
  it('finds a same-supplier, same-amount payment still waiting for the PC', () => {
    expect(findEarlierSupplierPayment([row()], identity, NOW)).toEqual({ at: '2026-12-04T14:13:04Z', waiting: true });
  });

  it('reports an applied payment as recorded, and picks the newest', () => {
    const rows = [
      row({ id: 'old', created_at: '2026-12-04T10:00:00Z' }),
      row({ id: 'new', created_at: '2026-12-04T14:00:00Z', local_status: 'applied' }),
    ];
    expect(findEarlierSupplierPayment(rows, identity, NOW)).toEqual({ at: '2026-12-04T14:00:00Z', waiting: false });
  });

  it('ignores other suppliers, amounts, currencies and action types', () => {
    const rows = [
      row({ payload: { supplierId: 's2', amount: '120.00', currency: 'USD' } }),
      row({ payload: { supplierId: 's1', amount: '121.00', currency: 'USD' } }),
      row({ payload: { supplierId: 's1', amount: '120', currency: 'LBP' } }),
      row({ type: 'customer_payment.create' }),
    ];
    expect(findEarlierSupplierPayment(rows, identity, NOW)).toBeNull();
  });

  it('ignores refused, failed, revoked and older-than-24h payments', () => {
    const rows = [
      row({ local_status: 'refused' }),
      row({ local_status: 'failed' }),
      row({ archived: 1 }),
      row({ created_at: new Date(NOW - DUPLICATE_PAYMENT_WINDOW_MS - 1).toISOString() }),
    ];
    expect(findEarlierSupplierPayment(rows, identity, NOW)).toBeNull();
  });

  it('formats amounts the same way as the payment payload', () => {
    expect(paymentAmount(120, 'USD')).toBe('120.00');
    expect(paymentAmount(500000, 'LBP')).toBe('500000');
  });
});

describe('earlier Wi-Fi payment check', () => {
  beforeEach(resetLanPayments);
  it('remembers payments recorded straight on the PC for 24 hours', () => {
    rememberLanPayment(identity, new Date(NOW - 60_000));
    expect(findEarlierLanPayment(identity, NOW)?.waiting).toBe(false);
    expect(findEarlierLanPayment({ ...identity, amount: '50.00' }, NOW)).toBeNull();
    expect(findEarlierLanPayment(identity, NOW + DUPLICATE_PAYMENT_WINDOW_MS)).toBeNull();
  });
});
