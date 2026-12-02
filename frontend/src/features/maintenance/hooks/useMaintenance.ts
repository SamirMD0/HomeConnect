import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { maintenanceApi } from '../api/maintenance.api';

export const maintenanceKeys = {
  all: ['maintenance'] as const,
  overview: () => [...maintenanceKeys.all, 'overview'] as const,
  preflight: () => [...maintenanceKeys.all, 'preflight'] as const,
};

export function useMaintenanceOverview() {
  return useQuery({ queryKey: maintenanceKeys.overview(), queryFn: maintenanceApi.overview });
}

/**
 * Preflight is not fetched on mount — it opens sockets and probes the database,
 * which is not something to do every time Settings is opened. The admin asks
 * for it.
 */
export function usePreflightReport(enabled: boolean) {
  return useQuery({ queryKey: maintenanceKeys.preflight(), queryFn: maintenanceApi.preflight, enabled });
}

/** On demand only: the checks read every order, payment and movement. */
export function useLedgerInvariants() {
  return useQuery({ queryKey: [...maintenanceKeys.all, 'ledger-invariants'], queryFn: maintenanceApi.ledgerInvariants, enabled: false, retry: false, gcTime: 0 });
}

export function useApplyRepairs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountPassword: string) => maintenanceApi.applyRepairs(accountPassword),
    // Pending repairs, history and preflight all change once repairs run.
    onSettled: () => queryClient.invalidateQueries({ queryKey: maintenanceKeys.all }),
  });
}

export function useResolveMigrations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountPassword, migrationNames }: { accountPassword: string; migrationNames: string[] }) =>
      maintenanceApi.resolveMigrations(accountPassword, migrationNames),
    onSettled: () => queryClient.invalidateQueries({ queryKey: maintenanceKeys.all }),
  });
}
