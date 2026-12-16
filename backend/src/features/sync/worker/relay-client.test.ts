import { describe, expect, it, vi } from 'vitest';
import { WorkerRelay } from './relay-client';
describe('branch stock rollout', () => {
  it.each([{}, { customerAdvances: false }, { customerAdvances: 'true' }, { customerAdvances: true }])('sends customer advance held only for boolean support: %j', async reply => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(reply)));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities');
    await relay.request('/records', { records: [{ entity: 'customer', data: { financialSummary: { summary: { totalOutstanding: '70.00', advanceHeldUsd: '30.00', advanceHeld: { USD: '30.00', LBP: '0' } } } } }] });
    const summary = JSON.parse((fetcher.mock.calls[1] as any)[1].body).records[0].data.financialSummary.summary;
    expect('advanceHeld' in summary).toBe(reply.customerAdvances === true);
  });
  it.each([{}, {branchStock: true}, {branchStock: true, inventoryCostUsd: false}, {branchStock: true, inventoryCostUsd: 'true'}])('strips costs from every entity until a relay explicitly supports them: %j', async reply => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(reply)));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities');
    await relay.request('/records', {records: [{entity: 'sales_order', data: {items: [{costUsd: '100', unitCostUsd: '100', quantity: 1}]}}]});
    expect(JSON.parse((fetcher.mock.calls[1] as any)[1].body).records[0].data).toEqual({items: [{quantity: 1}]});
  });
  it('sends costs only after an affirmative inventoryCostUsd capability', async () => {
    const fetcher = vi.fn(async () => new Response('{"branchStock":true,"inventoryCostUsd":true}'));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities');
    const record = {entity: 'sales_order', data: {items: [{costUsd: '100', quantity: 1}]}};
    await relay.request('/snapshot/page', {records: [record]});
    expect(JSON.parse((fetcher.mock.calls[1] as any)[1].body).records).toEqual([record]);
  });
  it.each([
    [{ branchStock: true, inventoryCostUsd: true }, false],
    [{ branchStock: true, inventoryCostUsd: true, costMissingFlag: 'true' }, false],
    [{ branchStock: true, inventoryCostUsd: true, costMissingFlag: true }, true],
  ])('sends the admin-only cost missing flag only to a relay that projects it: %j', async (reply, sent) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(reply)));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities');
    await relay.request('/records', {records: [{entity: 'product', data: {name: 'Blender', costBasis: 'MISSING', costMissing: true}}]});
    const data = JSON.parse((fetcher.mock.calls[1] as any)[1].body).records[0].data;
    expect('costMissing' in data).toBe(sent);
    expect(data.costBasis).toBe('MISSING');
  });
  const product = { stockQuantity: 14, unassignedQuantity: 2, inTransitQuantity: 3,
    branchQuantities: [{ branchId: 'a', quantity: 14 }], inventory: { recentMovements: [{ branchId: 'a', quantityAfter: 14 }] } };
  it.each([undefined, {}, { branchStock: false }])('new PC sends only legacy stock until an affirmative capability reply: %j', async reply => {
    const fetcher = vi.fn(async (url: any) => new Response(JSON.stringify(url.endsWith('/capabilities') ? reply ?? {} : {}), { status: reply === undefined && url.endsWith('/capabilities') ? 404 : 200 }));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities').catch(() => {});
    await relay.request('/records', { records: [{ entity: 'product', data: product }] });
    const data = JSON.parse((fetcher.mock.calls[1] as any)[1].body).records[0].data;
    expect(data).toEqual({ stockQuantity: 14, inventory: { recentMovements: [] } });
  });
  it('new PC sends branch quantities only to a relay advertising branch stock', async () => {
    const fetcher = vi.fn(async () => new Response('{"branchStock":true}'));
    const relay = new WorkerRelay('https://relay.example', 'secret', Date.now() + 120000, fetcher);
    await relay.request('/capabilities');
    await relay.request('/snapshot/page', { records: [{ entity: 'product', data: product }] });
    expect(JSON.parse((fetcher.mock.calls[1] as any)[1].body).records[0].data).toEqual(product);
  });
});
describe('relay batch size', () => {
  it('splits large record batches and acknowledges only after every part succeeds', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const relay = new WorkerRelay('https://relay.example', 'worker-secret', Date.now() + 120000, fetcher);
    await relay.request('/records', { pcSeq: '42', records: [{ data: 'x'.repeat(900000) }, { data: 'y'.repeat(900000) }] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, options] of fetcher.mock.calls) {
      expect(Buffer.byteLength(options.body)).toBeLessThan(1500000);
      expect(JSON.parse(options.body).pcSeq).toBe('42');
    }
    fetcher.mockReset().mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response('{}', { status: 503 }));
    await expect(relay.request('/records', { pcSeq: '43', records: [{ data: 'x'.repeat(900000) }, { data: 'y'.repeat(900000) }] })).rejects.toMatchObject({ status: 503 });
  });
});
describe('relay rate limit', () => {
  it('waits as long as the relay asks and then retries', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '7' } }))
      .mockResolvedValueOnce(new Response('{"ok":true}'));
    const wait = vi.fn(async () => undefined);
    const relay = new WorkerRelay('https://relay.example', 'worker-secret', Date.now() + 120000, fetcher, wait);
    await expect(relay.request('/records', { pcSeq: '1', records: [] })).resolves.toEqual({ ok: true });
    expect(wait).toHaveBeenCalledWith(7000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('gives up after three waits, or when the wait would pass the cycle deadline', async () => {
    const limited = () => new Response('{}', { status: 429, headers: { 'Retry-After': '1' } });
    const fetcher = vi.fn().mockImplementation(async () => limited());
    const wait = vi.fn(async () => undefined);
    await expect(new WorkerRelay('https://relay.example', 's', Date.now() + 120000, fetcher, wait).request('/records', { records: [] }))
      .rejects.toMatchObject({ status: 429 });
    expect(fetcher).toHaveBeenCalledTimes(4);
    fetcher.mockClear(); wait.mockClear();
    fetcher.mockImplementation(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '60' } }));
    await expect(new WorkerRelay('https://relay.example', 's', Date.now() + 30000, fetcher, wait).request('/records', { records: [] }))
      .rejects.toMatchObject({ status: 429 });
    expect(wait).not.toHaveBeenCalled();
  });
});
