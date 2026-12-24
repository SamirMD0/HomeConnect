// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), request: vi.fn() } }));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'ADMIN' } }) }));

import { click, mount, waitFor } from '../customers/test-dom';
import { useDeliverPrepaidPurchase } from '../prepaid/hooks/usePrepaidMutations';
import { depositPage, depositRow } from './deposit-test-data';
import { useDeposits } from './useDeposits';

let view: ReturnType<typeof mount>;
beforeEach(() => {
  view = mount();
  api.get.mockResolvedValue({ data: { data: depositPage([depositRow()]) } });
  api.post.mockResolvedValue({ data: { data: { id: 'p1', customer: { id: 'c1' } } } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

function Probe() {
  const list = useDeposits({ status: 'HELD', customerId: 'c1' });
  const deliver = useDeliverPrepaidPurchase('p1');
  return <><p>{list.data?.items[0]?.customer.name}</p><button type="button" onClick={() => deliver.mutate({})}>deliver</button></>;
}

it('asks the server for the deposits, and again after an old one is delivered', async () => {
  await view.render(<Probe />);
  await waitFor(() => expect(view.host.textContent).toContain('Rami Haddad'));
  expect(api.get.mock.calls).toEqual([['/treasury/deposits', { params: { status: 'HELD', customerId: 'c1' } }]]);
  await click('deliver');
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});
