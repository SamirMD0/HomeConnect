import { legacyStockProjection } from '../../../../../shared/branch-stock-projection';
import { projectCostVisibility, withoutAccountingFields } from '../../../../../shared/cost-visibility';
import { projectCustomerAdvances } from '../../../../../shared/customer-advance-projection';
import { withoutCostMissingFlag } from '../../../../../shared/product-cost-missing';
import { installationHeaders } from './installation-id';
export class RelayFailure extends Error {
  constructor(readonly status: number, readonly code?: string) { super('Cloud sync request failed'); }
}
export class CycleExpired extends Error {}

const MAX_RATE_LIMIT_WAITS = 3;
const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export class WorkerRelay {
  private first = true;
  private branchStock = false;
  private inventoryCost = false;
  private customerAdvances = false;
  /** A relay older than the "Cost missing" flag would pass it to staff phones. */
  private costMissingFlag = false;
  constructor(private readonly url: string, private readonly secret: string,
    private readonly deadline: number, private readonly fetcher: typeof fetch = fetch,
    private readonly wait: (ms: number) => Promise<void> = defaultWait) {}

  async request(path: string, body?: unknown, raw = false, waits = 0): Promise<any> {
    if (path === '/capabilities') { this.branchStock = false; this.inventoryCost = false; this.customerAdvances = false; this.costMissingFlag = false; }
    // The books never leave the shop PC, for any role or device.
    body = withoutAccountingFields(body);
    body = projectCustomerAdvances(body, this.customerAdvances);
    if (!this.costMissingFlag) body = withoutCostMissingFlag(body);
    body = projectCostVisibility(body, this.inventoryCost ? 'ADMIN' : undefined);
    const records = (body as { records?: any[] } | undefined)?.records;
    if (records && !this.branchStock) body = { ...(body as object), records: records.map(record => record.entity === 'product' ? { ...record, data: legacyStockProjection(record.data) } : record) };
    // Detail projections can make a count-bounded batch exceed the relay's 2 MB limit.
    const batch = body as { records?: unknown[] } | undefined;
    if (batch?.records && batch.records.length > 1 && Buffer.byteLength(JSON.stringify(body), 'utf8') > 1500000) {
      const middle = Math.ceil(batch.records.length / 2);
      await this.request(path, { ...batch, records: batch.records.slice(0, middle) });
      return this.request(path, { ...batch, records: batch.records.slice(middle) });
    }
    const remaining = this.deadline - Date.now();
    if (remaining <= 0) throw new CycleExpired();
    const timeout = Math.min(remaining, this.first ? 75000 : 20000);
    this.first = false;
    const signal = AbortSignal.timeout(timeout);
    // Refuse redirects: a relay address must never redirect the credential.
    const response = await this.fetcher(`${this.url}/relay/v1/worker${path}`, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${this.secret}`, ...installationHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // Rate limited: wait as long as the relay asks, while the cycle still has time.
    if (response.status === 429 && waits < MAX_RATE_LIMIT_WAITS) {
      const seconds = Number(response.headers.get('retry-after'));
      const delay = (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 60) : 5) * 1000;
      if (Date.now() + delay + 1000 < this.deadline) {
        await response.body?.cancel().catch(() => undefined);
        await this.wait(delay);
        return this.request(path, body, raw, waits + 1);
      }
    }
    if (response.status !== 200) {
      const data = await response.json().catch(() => ({})) as { code?: string; error?: { code?: string } };
      throw new RelayFailure(response.status, data.code ?? data.error?.code);
    }
    if (raw) return { bytes: await response.arrayBuffer(), mime: response.headers.get('content-type')?.split(';')[0] };
    const data = await response.json();
    if (path === '/capabilities') { this.branchStock = data?.branchStock === true; this.inventoryCost = data?.inventoryCostUsd === true; this.customerAdvances = data?.customerAdvances === true; this.costMissingFlag = data?.costMissingFlag === true; }
    return data;
  }
}
