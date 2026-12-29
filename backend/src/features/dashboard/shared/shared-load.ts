import { AsyncLocalStorage } from 'node:async_hooks';
import type { BranchScope } from '../../branches/branch-scope';

/**
 * The dashboard asks for the same records from several cards at once: overview, customer
 * figures and alerts all read customer balances, and every branch breakdown reads them
 * again. A load already running for the same arguments is shared instead of repeated.
 * Nothing is kept once it finishes, so a later request always reads fresh records.
 * Callers must treat the shared records as read-only.
 *
 * Inside `withSharedReads` a finished load is also kept until that one calculation ends,
 * so the parts of a heavy report can run one after another and still read things once.
 */
const kept = new AsyncLocalStorage<Map<string, Promise<unknown>>>();
const running = new Map<string, Promise<unknown>>();

export function sharedLoad<T>(name: string, parts: unknown[], load: () => Promise<T>): Promise<T> {
  const key = name + ':' + JSON.stringify(parts);
  const own = kept.getStore();
  const mine = own?.get(key) as Promise<T> | undefined;
  if (mine) return mine;
  const existing = running.get(key) as Promise<T> | undefined;
  if (existing) {
    own?.set(key, existing);
    return existing;
  }
  const started = load().finally(() => {
    if (running.get(key) === started) running.delete(key);
  });
  running.set(key, started);
  own?.set(key, started);
  return started;
}

/** Every read inside `work` is made once and forgotten when it ends. Nested calls share the outer one. */
export function withSharedReads<T>(work: () => Promise<T>): Promise<T> {
  return kept.getStore() ? work() : kept.run(new Map(), work);
}

/**
 * Runs the parts of a heavy report in turn and lets waiting requests in between them,
 * so the rest of the app keeps answering while a report is prepared.
 */
export async function inTurn<const Parts extends ReadonlyArray<() => unknown>>(
  parts: Parts
): Promise<{ -readonly [K in keyof Parts]: Awaited<ReturnType<Parts[K]>> }> {
  const results: unknown[] = [];
  for (const part of parts) {
    results.push(await part());
    await new Promise((resolve) => setImmediate(resolve));
  }
  return results as { -readonly [K in keyof Parts]: Awaited<ReturnType<Parts[K]>> };
}

/** The same branches in any order are the same scope. */
export function scopeKey(scope: BranchScope): string {
  return scope.mode + ':' + [...scope.branchIds].sort().join(',');
}
