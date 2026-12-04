/** Phase 2A's opt-in fixtures may use their original sandbox or the same local
 * disposable database as CI. Never accept a shop database or a remote host. */
import type { PrismaClient } from '@prisma/client';
export function assertPhase2aDatabase(value = process.env.DATABASE_URL): void {
  let url: URL;
  try { url = new URL(value ?? ''); } catch { throw new Error('A local Phase 2A test database is required'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('A local Phase 2A test database is required');
  if (url.pathname === '/homeconnect_test_phase2a') return;
  if (url.pathname === '/homeconnect_ci_phase4_phase5_phase6' && ['5432', '55432', '55433'].includes(url.port)) return;
  throw new Error('A local Phase 2A test database is required');
}

/** These fixtures retain their audit rows, but must not leave extra active shops
 * behind for older suites which intentionally require one active fixture branch. */
export async function retirePhase2aBranches(db: PrismaClient, ownerIds: string[]): Promise<void> {
  if (process.env.RUN_BRANCH_STOCK_DB_TESTS !== '1' || !ownerIds.length) return;
  assertPhase2aDatabase();
  await db.branch.updateMany({ where: { createdById: { in: ownerIds } }, data: { isActive: false } });
}
