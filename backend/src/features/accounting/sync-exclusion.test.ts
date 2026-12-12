import { describe, expect, it } from 'vitest';
import { projectCostVisibility, withoutAccountingFields } from '../../../../shared/cost-visibility';
import { WorkerRelay } from '../sync/worker/relay-client';

const accountingNames = ['accountingLocationCostUsd', 'accountingGroupId', 'ledgerAccountId', 'counterAccountId', 'accountSystemKey', 'exactInventoryUsd',
  'openingEntryId', 'captureLiveAt', 'homeBranchId', 'journalEntry', 'journalEntries', 'journalLines', 'ledgerAccount', 'postingRules', 'accountingEvent', 'accountingSettings'];

function keysDeep(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach(item => keysDeep(item, found));
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { found.add(key); keysDeep(child, found); }
  return found;
}
const leaked = (value: unknown) => [...keysDeep(value)].filter(key => accountingNames.includes(key));

// A payload shaped like the PC's sync batch, with accounting data placed at every
// depth: on records, inside nested arrays, and in action results and errors.
const payload = {
  records: [
    { entity: 'stockMovement', id: 'm1', data: { id: 'm1', quantity: 2, accountingLocationCostUsd: '12.000000', accountingGroupId: 'g1', branch: { id: 'b1', homeBranchId: 'b1' } } },
    { entity: 'supplierTransaction', id: 's1', data: { id: 's1', amount: '10', counterAccountId: 'a1', lines: [{ id: 'l1', ledgerAccountId: 'a2', amount: '10' }] } },
    { entity: 'product', id: 'p1', data: { id: 'p1', name: 'Fridge', journalEntries: [{ number: 'JV-2027-000001', journalLines: [{ accountSystemKey: 'INVENTORY', exactInventoryUsd: '1.000000' }] }] } },
  ],
  results: [{ id: 'q1', status: 'done', result: { accountingEvent: { id: 'e1' }, journalEntry: { id: 'j1' }, ok: true } }],
  error: { message: 'refused', details: { accountingSettings: { openingEntryId: 'x', captureLiveAt: '2027-01-01', homeBranchId: 'b1' }, postingRules: [] } },
};

describe('accounting stays off every sync payload', () => {
  it('strips accounting fields at every depth for every role', () => {
    const clean = withoutAccountingFields(payload);
    expect(leaked(clean)).toEqual([]);
    expect(clean.records[0].data).toEqual({ id: 'm1', quantity: 2, branch: { id: 'b1' } });
    expect(clean.records[1].data.lines).toEqual([{ id: 'l1', amount: '10' }]);
    expect(clean.results[0].result).toEqual({ ok: true });
  });

  it('hides accounting fields from staff responses and keeps them for the admin PC screens', () => {
    for (const role of ['EMPLOYEE', 'ACCOUNTANT', undefined]) expect(leaked(projectCostVisibility(payload, role))).toEqual([]);
    expect(leaked(projectCostVisibility(payload, 'ADMIN')).length).toBeGreaterThan(0);
  });

  it('sends no accounting field to the relay even when it accepts admin cost data', async () => {
    const sent: unknown[] = [];
    const fetcher = (async (_url: string, init?: RequestInit) => {
      if (init?.body) sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ branchStock: true, inventoryCostUsd: true, customerAdvances: true, ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const relay = new WorkerRelay('https://relay.invalid', 'secret', Date.now() + 60_000, fetcher);
    await relay.request('/capabilities');
    await relay.request('/push', payload);
    await relay.request('/results', { results: payload.results, error: payload.error });
    expect(sent).toHaveLength(2);
    for (const body of sent) expect(leaked(body)).toEqual([]);
    // Ordinary data still travels, including admin cost data the relay accepts.
    expect((sent[0] as typeof payload).records[2].data).toMatchObject({ id: 'p1', name: 'Fridge' });
  });
});
