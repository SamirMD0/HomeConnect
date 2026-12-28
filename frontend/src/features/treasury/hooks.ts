import { useContext, useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../hooks/useAuth';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';
import { useBusyLock } from '../updates/UpdateBusyContext';
import { treasuryGet, treasuryWrite } from './api';
import type { Badges } from './types';

export function useTreasuryContext() {
  const { user } = useAuth();
  const scope = useContext(BranchScopeContext);
  const allowed = !!user && ['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(user.role);
  const scopeKey =
    scope?.selection?.kind === 'branch' ? scope.selection.branchId : scope?.selection?.kind;
  return {
    user,
    scope,
    allowed,
    enabled: allowed && !!scope?.ready && scope.selection?.kind !== 'none',
    canWrite: allowed && scope?.selection?.kind === 'branch',
    admin: user?.role === 'ADMIN',
    key: ['treasury', user?.id, user?.role, scopeKey] as const,
  };
}
export function useTreasuryQuery<T>(
  path: string,
  params?: Record<string, string | number | boolean | undefined>,
  enabled = true
) {
  const context = useTreasuryContext();
  return useQuery({
    queryKey: [...context.key, path, params],
    queryFn: () => treasuryGet<T>(path, params),
    enabled: context.enabled && enabled,
    retry: false,
    refetchInterval: 60_000,
  });
}
export function useTreasuryMutation() {
  const client = useQueryClient();
  const id = useId();
  const mutation = useMutation({
    mutationFn: (input: { path: string; body?: unknown; method?: 'post' | 'patch' | 'delete' }) =>
      treasuryWrite(input.path, input.body, input.method),
    onSuccess: async () => {
      await Promise.all(
        [
          'treasury',
          'dashboard',
          'reports',
          'maintenance',
          'customers',
          'customer',
          'receivables',
          'financial-ledger',
          'debts',
          'installment-plans',
          'sales-orders',
          'customer-statement',
          'customer-activity',
          'suppliers',
          'supplier',
          'supplier-ledger',
          'supplier-transactions',
        ].map((root) => client.invalidateQueries({ queryKey: [root] }))
      );
    },
  });
  useBusyLock(
    `treasury-${id}`,
    mutation.isPending,
    'Treasury payment in progress / عملية مالية قيد التنفيذ'
  );
  return mutation;
}
export function useTreasuryBadge(): number {
  const context = useTreasuryContext();
  const query = useTreasuryQuery<Badges>('badges');
  return context.enabled && !query.isError ? (query.data?.total ?? 0) : 0;
}
