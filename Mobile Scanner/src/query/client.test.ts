import { MutationObserver, onlineManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it } from 'vitest';
import { queryClient } from './client';

afterEach(() => { onlineManager.setOnline(true); queryClient.clear(); });

it('reads the phone copy and saves without a signal', async () => {
  onlineManager.setOnline(false);
  const query = new QueryObserver(queryClient, { queryKey: ['places'], queryFn: async () => 'read' });
  const stop = query.subscribe(() => {});
  await expect.poll(() => query.getCurrentResult().data).toBe('read');
  stop();
  const save = new MutationObserver(queryClient, { mutationFn: async () => 'saved' });
  expect(await Promise.race([save.mutate(), new Promise((done) => setTimeout(() => done('waiting'), 200))])).toBe('saved');
});

it('reads again when the connection returns', async () => {
  let reads = 0;
  const query = new QueryObserver(queryClient, { queryKey: ['again'], staleTime: 0, queryFn: async () => ++reads });
  queryClient.mount();
  const stop = query.subscribe(() => {});
  await expect.poll(() => reads).toBe(1);
  onlineManager.setOnline(false);
  onlineManager.setOnline(true);
  await expect.poll(() => reads).toBe(2);
  stop();
  queryClient.unmount();
});
