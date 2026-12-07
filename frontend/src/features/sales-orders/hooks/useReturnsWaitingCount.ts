import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../hooks/useAuth';
import { salesReturnsApi } from '../api/sales-orders.api';

/**
 * Return requests and accountant returns waiting for an admin, for the badge on
 * the Returns item. Staff never ask for it, and never see a figure an admin
 * left in the cache on the same computer.
 */
export function useReturnsWaitingCount(): number {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const query = useQuery({
    queryKey: ['sales-returns', 'counts'],
    queryFn: salesReturnsApi.counts,
    enabled: isAdmin,
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  return isAdmin ? query.data?.total ?? 0 : 0;
}
