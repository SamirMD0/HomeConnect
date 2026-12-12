/** Accounting fixtures write journals and settings, so they may only run against
 * the disposable accounting database: locally on 127.0.0.1:55432/55433, or the
 * CI Postgres service on localhost:5432. Never a shop database or a remote host. */
const ACCOUNTING_DB = '/homeconnect_ci_phase4_phase5_phase6';
const ACCOUNTING_PORTS = ['5432', '55432', '55433'];

export function assertAccountingDatabase(value = process.env.DATABASE_URL): void {
  const refuse = () => new Error('Accounting tests require the disposable accounting test database');
  let url: URL;
  try {
    url = new URL(value ?? '');
  } catch {
    throw refuse();
  }
  const local = ['postgres:', 'postgresql:'].includes(url.protocol) && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (!local || url.pathname !== ACCOUNTING_DB || !ACCOUNTING_PORTS.includes(url.port)) throw refuse();
}
