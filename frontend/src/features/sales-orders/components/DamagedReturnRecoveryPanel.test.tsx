import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DamagedReturnRecoveryPanel } from './DamagedReturnRecoveryPanel';
import type { SalesReturn } from '../types/sales-orders.types';

const state = vi.hoisted(() => ({role: 'ADMIN', canWrite: true, branchId: 'b1'}));
vi.mock('../../../hooks/useAuth', () => ({useAuth: () => ({user: {role: state.role}})}));
vi.mock('../../inventory/components/BranchStock', () => ({useStockBranch: () => state}));
const line = {id: 'i1', productId: 'p1', salesOrderStockFulfillmentId: 'f1', productNameSnapshot: 'Made-up fridge', quantity: 2, stockDisposition: 'DAMAGED'};
const record = {id: 'r1', branchId: 'b1', items: [line]} as unknown as SalesReturn;
function render(value = record) { return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><DamagedReturnRecoveryPanel salesReturn={value} /></QueryClientProvider>); }
describe('damaged return recovery controls', () => {
  beforeEach(() => {Object.assign(state, {role: 'ADMIN', canWrite: true, branchId: 'b1'});});
  it('offers an admin the full line outside the printed customer document', () => {
    const html = render();
    expect(html).toContain('no-print');
    expect(html).toContain('Made-up fridge');
    expect(html).toContain('Return to stock');
    expect(html).toContain('إعادة إلى المخزون');
    expect(html).not.toContain('password');
  });
  it.each(['EMPLOYEE', 'ACCOUNTANT'])('shows no controls to %s with cached admin data', role => {state.role = role; expect(render()).toBe('');});
  it('does not offer a second recovery or a reversed return', () => {
    expect(render({...record, reversal: {id: 'rev', returnNumber: 'REV'}})).toBe('');
    const recovered = render({...record, items: [{...record.items[0], recoveredAt: '2026-12-05T10:00:00Z'}]});
    expect(recovered).toContain('Already returned to stock');
    expect(recovered).not.toContain('<button');
  });
  it('blocks all branches and the wrong branch', () => {
    state.canWrite = false;
    expect(render()).toContain('disabled');
    state.canWrite = true; state.branchId = 'other';
    expect(render()).toContain('disabled');
  });
});
