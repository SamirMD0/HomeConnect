import { useQuery } from '@tanstack/react-query';
import { prepaidApi } from '../api/prepaid.api';

export const prepaidQueryKeyPrefix = ['prepaid-purchases'] as const;

export const prepaidDetailQueryKey = (id: string) =>
  [...prepaidQueryKeyPrefix, 'detail', id] as const;

export const usePrepaidPurchase = (id: string | null) =>
  useQuery({
    queryKey: prepaidDetailQueryKey(id ?? ''),
    queryFn: () => prepaidApi.getPrepaidPurchase(id!),
    enabled: Boolean(id),
  });
