/**
 * The one source of places for every screen: which warehouses a branch has for a
 * product and what each holds. Screens read it through `useProductPlaces`; the
 * rules are in places-model.
 */
import { useQueries } from '@tanstack/react-query';
import { useLookup } from '../lookup/useLookup';
import { NO_PLACES, placeStatus, type PlaceRef, type Places } from './places-model';
import { branchPlaces } from './warehouse-api';

export * from './places-model';

const refKey = (productId: string, branchId: string) => `${branchId}:${productId}`;

export function useProductPlaces(refs: PlaceRef[]): (productId: string | null | undefined, branchId: string | null | undefined) => Places {
  const lookup = useLookup();
  const wanted = [...new Map(refs.filter((ref) => ref.productId && ref.branchId).map((ref) => [refKey(ref.productId, ref.branchId), ref])).values()];
  const queries = useQueries({
    queries: wanted.map((ref) => ({
      queryKey: lookup.key('places', ref),
      queryFn: () => branchPlaces(lookup.client, ref.productId, ref.branchId),
      enabled: Boolean(lookup.client.baseUrl),
    })),
  });
  const found = new Map<string, Places>(wanted.map((ref, index) => {
    const query = queries[index]!;
    return [refKey(ref.productId, ref.branchId), { status: placeStatus(query), data: query.data ?? null, retry: () => void query.refetch() }];
  }));
  return (productId, branchId) => (productId && branchId ? found.get(refKey(productId, branchId)) : undefined) ?? NO_PLACES;
}

/** One product in one branch. */
export function usePlaces(productId: string | null | undefined, branchId: string | null | undefined): Places {
  const of = useProductPlaces(productId && branchId ? [{ productId, branchId }] : []);
  return of(productId, branchId);
}
