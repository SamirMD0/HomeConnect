import { describe, expect, it, vi } from 'vitest';
import { inTurn, sharedLoad, withSharedReads } from './shared-load';

describe('shared reads', () => {
  it('makes each read once inside one calculation and reads again in the next', async () => {
    const load = vi.fn(async () => load.mock.calls.length);
    const twice = () => withSharedReads(async () => [await sharedLoad('x', [1], load), await sharedLoad('x', [1], load)]);
    expect(await twice()).toEqual([1, 1]);
    expect(await twice()).toEqual([2, 2]);
  });

  it('keeps nothing after a read ends outside a calculation', async () => {
    const load = vi.fn(async () => 'rows');
    await sharedLoad('y', [], load);
    await sharedLoad('y', [], load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps different arguments apart', async () => {
    await withSharedReads(async () => {
      expect(await sharedLoad('z', ['a'], async () => 'a')).toBe('a');
      expect(await sharedLoad('z', ['b'], async () => 'b')).toBe('b');
    });
  });

  it('does not carry a failed read into the next calculation', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('down')).mockResolvedValue('rows');
    await expect(withSharedReads(() => sharedLoad('f', [], load))).rejects.toThrow('down');
    expect(await withSharedReads(() => sharedLoad('f', [], load))).toBe('rows');
  });
});

describe('parts in turn', () => {
  it('runs one part at a time, in order, and lets waiting work in between', async () => {
    const seen: string[] = [];
    const part = (name: string) => async () => {
      seen.push(name + ' starts');
      await Promise.resolve();
      seen.push(name + ' ends');
      if (name === 'a') setImmediate(() => seen.push('other request'));
      return name;
    };
    expect(await inTurn([part('a'), part('b')])).toEqual(['a', 'b']);
    expect(seen).toEqual(['a starts', 'a ends', 'other request', 'b starts', 'b ends']);
  });

  it('stops at the first part that fails', async () => {
    const later = vi.fn();
    await expect(inTurn([async () => { throw new Error('down'); }, later])).rejects.toThrow('down');
    expect(later).not.toHaveBeenCalled();
  });
});
