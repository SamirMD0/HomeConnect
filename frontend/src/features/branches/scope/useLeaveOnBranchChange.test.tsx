// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BranchScopeContext, type BranchScopeContextValue } from './BranchScopeProvider';
import type { BranchSelection } from './branch-scope-store';
import { followRecordToBranch, useLeaveOnBranchChange } from './useLeaveOnBranchChange';

function Profile() {
  const leaving = useLeaveOnBranchChange('/customers');
  return leaving ? null : <p>Customer profile</p>;
}

let root: Root;
let container: HTMLDivElement;
const value = (selection: BranchSelection): BranchScopeContextValue => ({
  ready: true, branches: [], selection, selectedBranch: null, select: () => {},
});
const render = async (selection: BranchSelection) => {
  await act(async () => {
    root.render(
      <BranchScopeContext.Provider value={value(selection)}>
        <MemoryRouter initialEntries={['/customers/c1']}>
          <Routes>
            <Route path="/customers/:id" element={<Profile />} />
            <Route path="/customers" element={<p>Customers list</p>} />
          </Routes>
        </MemoryRouter>
      </BranchScopeContext.Provider>
    );
  });
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

describe('useLeaveOnBranchChange', () => {
  it('stays while the branch is unchanged, and goes to the list when another branch is picked', async () => {
    await render({ kind: 'branch', branchId: 'b1' });
    await render({ kind: 'branch', branchId: 'b1' });
    expect(container.textContent).toBe('Customer profile');
    await render({ kind: 'branch', branchId: 'b2' });
    expect(container.textContent).toBe('Customers list');
  });
  it('also leaves when switching to All branches', async () => {
    await render({ kind: 'branch', branchId: 'b1' });
    await render({ kind: 'all' });
    expect(container.textContent).toBe('Customers list');
  });
  it('stays when the page follows its own record to the new branch (after a transfer)', async () => {
    await render({ kind: 'branch', branchId: 'b1' });
    followRecordToBranch('b2');
    await render({ kind: 'branch', branchId: 'b2' });
    expect(container.textContent).toBe('Customer profile');
    await render({ kind: 'branch', branchId: 'b3' });
    expect(container.textContent).toBe('Customers list');
  });
});
