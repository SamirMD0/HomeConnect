import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pricingCardApi } from '../api/pricing-card.api';
import type { BrandLogoInput, CreateBrandInput } from '../types/pricing-card.types';

export const brandLogoKeys = {
  all: ['brand-logos'] as const,
  list: (activeOnly: boolean) => ['brand-logos', 'list', activeOnly] as const,
};

export function useBrandLogos(activeOnly = true) {
  return useQuery({ queryKey: brandLogoKeys.list(activeOnly), queryFn: () => pricingCardApi.brandLogos(activeOnly) });
}

export function useCreateBrandLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBrandInput) => pricingCardApi.createBrandLogo(input),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: brandLogoKeys.all }),
      queryClient.invalidateQueries({ queryKey: ['products', 'brands'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-card-index'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-cards'] }),
    ]),
  });
}

export function useUpdateBrandLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: BrandLogoInput }) => pricingCardApi.updateBrandLogo(id, input),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: brandLogoKeys.all }),
      queryClient.invalidateQueries({ queryKey: ['products', 'brands'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-card-index'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-cards'] }),
    ]),
  });
}

export function useArchiveBrandLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => pricingCardApi.archiveBrandLogo(id),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: brandLogoKeys.all }),
      queryClient.invalidateQueries({ queryKey: ['products', 'brands'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-card-index'] }),
      queryClient.invalidateQueries({ queryKey: ['pricing-cards'] }),
    ]),
  });
}
