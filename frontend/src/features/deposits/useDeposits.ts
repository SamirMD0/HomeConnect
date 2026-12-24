import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { treasuryGet } from '../treasury/api';
import { useTreasuryContext } from '../treasury/hooks';
import type { DepositPage, DepositQuery } from './deposits.types';

/** One page of deposits. Every treasury save refreshes it, and the last page stays on screen while the next one loads. */
export function useDeposits({ search, ...query }: DepositQuery, enabled = true) {
  const context = useTreasuryContext();
  // The query fires once typing pauses.
  const settled = useDebouncedValue(search?.trim() ?? '');
  const params = { ...query, search: settled || undefined };
  return useQuery({
    queryKey: [...context.key, 'deposits', params],
    queryFn: () => treasuryGet<DepositPage>('deposits', params),
    enabled: context.enabled && enabled,
    retry: false,
    placeholderData: (previous) => previous,
  });
}
