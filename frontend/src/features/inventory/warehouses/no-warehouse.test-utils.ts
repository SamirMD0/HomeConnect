import type * as Places from './places';

/**
 * For screen tests of a branch without a warehouse: the place hooks answer "none"
 * at once, so the screen behaves as it did before warehouses.
 * Use as `vi.mock('.../warehouses/places', async (original) => noWarehouse(await original()))`.
 */
export function noWarehouse(actual: unknown): typeof Places {
  const places = actual as typeof Places;
  return {
    ...places,
    usePlaces: () => places.knownPlaces(undefined),
    useProductPlaces: () => places.knownPlaces(undefined),
    useProductStockByPlace: (() => ({ data: undefined, isError: false, refetch: async () => undefined })) as unknown as typeof places.useProductStockByPlace,
  };
}
