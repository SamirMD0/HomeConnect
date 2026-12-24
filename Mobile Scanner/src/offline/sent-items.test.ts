import { describe, expect, it } from 'vitest';
import type { OutboxRow } from './outbox';
import { RECEIVED_SHOWN_MS, sentItems } from './sent-items';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const row = (id: string, local_status: OutboxRow['local_status'], payload: object, extra: Partial<OutboxRow> = {}) =>
  ({
    id, type: 'supplier_payment.create', local_status, payload: JSON.stringify(payload), summary: `Payment ${id}`,
    created_at: '2026-12-16T11:59:00Z', updated_at: '2026-12-16T11:59:30Z', archived: 0, ...extra,
  }) as OutboxRow;

describe('sent payments shown before the PC answers', () => {
  const mine = (payload: Record<string, unknown>) => payload.supplierId === 's1';

  it('shows a just-sent payment at once as Sent, only for its own supplier', () => {
    const items = sentItems([
      row('a', 'pending', { supplierId: 's1', amount: '50.00', currency: 'USD' }),
      row('b', 'pending', { supplierId: 's2', amount: '70.00', currency: 'USD' }),
    ], 'supplier_payment.create', mine, NOW);
    expect(items).toEqual([expect.objectContaining({ id: 'a', state: 'sent', label: 'Sent', amount: '50.00', currency: 'USD' })]);
  });

  it('turns into Received on PC, then leaves once the PC records had time to arrive', () => {
    const applied = row('a', 'applied', { supplierId: 's1', amount: '50.00', currency: 'USD' });
    expect(sentItems([applied], 'supplier_payment.create', mine, NOW)[0]).toMatchObject({ state: 'received', label: 'Received on PC' });
    expect(sentItems([applied], 'supplier_payment.create', mine, Date.parse(applied.updated_at) + RECEIVED_SHOWN_MS + 1)).toEqual([]);
  });

  it('marks refused and failed payments so the user can see why', () => {
    const items = sentItems([
      row('a', 'refused', { supplierId: 's1', amount: '50.00' }),
      row('b', 'failed', { supplierId: 's1', amount: '10.00' }),
    ], 'supplier_payment.create', mine, NOW);
    expect(items.map((item) => item.label)).toEqual(['Failed – tap to see why', 'Failed – tap to see why']);
  });

  it('takes several action types at once', () => {
    const items = sentItems([row('a', 'pending', { supplierId: 's1' }), row('b', 'pending', { supplierId: 's1' }, { type: 'deposit.use' }), row('c', 'pending', { supplierId: 's1' }, { type: 'expense.create' })],
      ['supplier_payment.create', 'deposit.use'], mine, NOW);
    expect(items.map((item) => item.id).sort()).toEqual(['a', 'b']);
  });

  it('skips other action types, revoked rows and unreadable payloads', () => {
    const items = sentItems([
      row('a', 'pending', { supplierId: 's1' }, { type: 'customer_payment.create' }),
      row('b', 'pending', { supplierId: 's1' }, { archived: 1 }),
      { ...row('c', 'pending', {}), payload: '{broken' },
    ], 'supplier_payment.create', mine, NOW);
    expect(items).toEqual([]);
  });
});
