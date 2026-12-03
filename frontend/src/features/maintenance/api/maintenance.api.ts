import { api } from '../../../services/api';
import { LedgerInvariants, MaintenanceOverview, PreflightReport, RepairOutcome, ResolveMigrationOutcome, ThermalReconcileNotesView } from '../types/maintenance.types';

interface ApiResponse<T> { success: boolean; data: T }

export const maintenanceApi = {
  overview: async (): Promise<MaintenanceOverview> =>
    (await api.get<ApiResponse<MaintenanceOverview>>('/admin/maintenance')).data.data,

  thermalReconcileNotes: async (): Promise<ThermalReconcileNotesView> =>
    (await api.get<ApiResponse<ThermalReconcileNotesView>>('/admin/maintenance/thermal-reconcile-notes')).data.data,

  /** Read-only: lists rows that break a money or stock rule. Repairs nothing. */
  ledgerInvariants: async (): Promise<LedgerInvariants> =>
    (await api.get<ApiResponse<LedgerInvariants>>('/admin/maintenance/ledger-invariants')).data.data,

  /** Read-only, safe to run at any time. */
  preflight: async (): Promise<PreflightReport> =>
    (await api.get<ApiResponse<PreflightReport>>('/admin/preflight')).data.data,

  /**
   * The ZIP is authenticated, so it must come through axios rather than a bare
   * link, which cannot send the Bearer token.
   */
  exportDiagnostics: async (): Promise<Blob> =>
    (await api.get('/admin/diagnostics/export', { responseType: 'blob' })).data,

  applyRepairs: async (accountPassword: string): Promise<RepairOutcome[]> =>
    (await api.post<ApiResponse<{ outcomes: RepairOutcome[] }>>('/admin/maintenance/apply', {
      accountPassword,
      confirmation: 'APPLY',
    })).data.data.outcomes,

  /** Records hand-applied updates as done. Runs none of the update's own SQL. */
  resolveMigrations: async (accountPassword: string, migrationNames: string[]): Promise<ResolveMigrationOutcome[]> =>
    (await api.post<ApiResponse<{ outcomes: ResolveMigrationOutcome[] }>>('/admin/maintenance/migrations/resolve', {
      accountPassword,
      migrationNames,
      confirmation: 'RESOLVE',
    })).data.data.outcomes,
};
