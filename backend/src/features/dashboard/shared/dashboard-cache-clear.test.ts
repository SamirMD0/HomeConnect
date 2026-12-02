import { describe, expect, it } from 'vitest';
import { DashboardCache } from './dashboard-cache';

describe('dashboard cache clear', () => {
  it('does not keep figures that were being computed when the cache was cleared', async () => {
    const cache = new DashboardCache();
    let finish!: (value: string) => void;
    const running = cache.getOrCreate('alerts:x', 60_000, () => new Promise<string>((resolve) => { finish = resolve; }));
    cache.clear('alerts:');
    finish('before the change');
    expect(await running).toBe('before the change');
    expect(await cache.getOrCreate('alerts:x', 60_000, async () => 'after the change')).toBe('after the change');
    expect(await cache.getOrCreate('alerts:x', 60_000, async () => 'not computed again')).toBe('after the change');
  });
});
