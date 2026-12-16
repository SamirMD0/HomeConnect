import { useQuery } from '@tanstack/react-query';
import { stockExceptionKeys, stockExceptionsApi } from '../api/stock-exceptions.api';

/** Units each branch holds aside for one product (Missing or Not sellable). */
export const useHeldForProduct = (productId: string) =>
  useQuery({ queryKey: stockExceptionKeys.product(productId), queryFn: () => stockExceptionsApi.heldForProduct(productId) });

/** Open Missing / Not sellable counts for the dashboard tile and page tabs. */
export const useStockExceptionSummary = () =>
  useQuery({ queryKey: stockExceptionKeys.summary, queryFn: stockExceptionsApi.summary });
