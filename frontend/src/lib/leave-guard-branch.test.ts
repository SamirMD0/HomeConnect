import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeBranchSafely, setLeaveGuard } from './leave-guard';

let clear = () => undefined as void;
afterEach(() => clear());

describe('changing branch', () => {
  it('goes ahead when no page guards typed work', () => {
    const change = vi.fn();
    changeBranchSafely(change);
    expect(change).toHaveBeenCalledOnce();
  });

  it('asks a page that starts empty in another branch', () => {
    const change = vi.fn(), ask = vi.fn();
    clear = setLeaveGuard(ask, true);
    changeBranchSafely(change);
    expect(ask).toHaveBeenCalledWith(change);
    expect(change).not.toHaveBeenCalled();
  });

  it('does not ask a page that keeps its work, such as New sale', () => {
    const change = vi.fn(), ask = vi.fn();
    clear = setLeaveGuard(ask);
    changeBranchSafely(change);
    expect(ask).not.toHaveBeenCalled();
    expect(change).toHaveBeenCalledOnce();
  });
});
