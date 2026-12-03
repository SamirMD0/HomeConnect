import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReturnsWaitingCount } from './useReturnsWaitingCount';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { role: auth.role } }) }));

function Probe() { return <span>{useReturnsWaitingCount()}</span>; }
const render = () => {
  const client = new QueryClient();
  client.setQueryData(['sales-returns', 'counts'], { pendingRequests: 3, awaitingReview: 1, total: 4 });
  return renderToStaticMarkup(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
};

describe('returns waiting count', () => {
  beforeEach(() => { auth.role = 'ADMIN'; });
  it('gives an admin the total', () => expect(render()).toBe('<span>4</span>'));
  it.each(['EMPLOYEE', 'ACCOUNTANT'])('gives %s nothing, even when an admin figure is cached', (role) => {
    auth.role = role;
    expect(render()).toBe('<span>0</span>');
  });
});
