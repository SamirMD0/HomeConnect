import { useMutation, useQuery } from '@tanstack/react-query';
import { pricingCardApi } from '../api/pricing-card.api';
import type { PricingCardQuery, PricingCardSecretPreviewInput, RecordPricingCardPrintInput } from '../types/pricing-card.types';
import { retryUnlessRefused } from './retry';

export const pricingCardKeys = {
  all: ['pricing-cards'] as const,
  single: (productId: string, query: PricingCardQuery) => ['pricing-cards', 'single', productId, query] as const,
  bulk: (productIds: string[], query: PricingCardQuery) => ['pricing-cards', 'bulk', [...productIds].sort().join(','), query] as const,
};

export function usePricingCard(productId: string, query: PricingCardQuery) {
  return useQuery({
    queryKey: pricingCardKeys.single(productId, query),
    queryFn: () => pricingCardApi.pricingCard(productId, query),
    enabled: Boolean(productId && query.templateId),
    retry: retryUnlessRefused,
  });
}

export function usePricingCards(productIds: string[], query: PricingCardQuery) {
  return useQuery({
    queryKey: pricingCardKeys.bulk(productIds, query),
    queryFn: () => pricingCardApi.pricingCards(productIds, query),
    enabled: productIds.length > 0 && Boolean(query.templateId),
    retry: retryUnlessRefused,
  });
}

export function useRecordPricingCardPrint() {
  return useMutation({ mutationFn: (input: RecordPricingCardPrintInput) => pricingCardApi.recordPrint(input) });
}

export function usePricingCardSecretPreview() {
  return useMutation({
    mutationFn: ({ productId, input }: { productId: string; input: PricingCardSecretPreviewInput }) =>
      pricingCardApi.pricingCardSecretPreview(productId, input),
  });
}
