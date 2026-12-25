import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../services/api';
import { salesOrderKeys } from '../hooks/useSalesOrders';
import type { SalesOrder } from '../types/sales-orders.types';
import type { BranchStock, PaymentMethod, SaleCurrency, buildNewSalePayload } from './new-sale-model';

export interface SaleBoxOption { id: string; name: string; kind: 'CUSTODY' | 'BRANCH_CASH' | 'BANK' | 'CHEQUE_WALLET'; currency: SaleCurrency; isDefault: boolean }
export interface ProductStock { productId: string; branches: BranchStock[] }

export const newSaleApi = {
  checkout: async (input: ReturnType<typeof buildNewSalePayload>): Promise<SalesOrder> => (await api.post('/sales-orders/new-sale', input)).data.data,
  boxes: async (currency: SaleCurrency, method: PaymentMethod): Promise<SaleBoxOption[]> =>
    (await api.get('/sales-orders/new-sale/boxes', { params: { currency, method } })).data.data,
  rate: async (): Promise<{ rate: string; effectiveFrom: string } | null> =>
    (await api.get('/sales-orders/new-sale/rate')).data.data,
  stock: async (productIds: string[]): Promise<ProductStock[]> =>
    (await api.get('/sales-orders/new-sale/stock', { params: { productIds: productIds.join(',') } })).data.data,
};

/** Boxes for one currency and method in the selected branch; refetched when the branch changes. */
export const useSaleBoxes = (branchId: string | null, currency: SaleCurrency, method: PaymentMethod) => useQuery({
  queryKey: ['new-sale', 'boxes', branchId, currency, method], queryFn: () => newSaleApi.boxes(currency, method), enabled: Boolean(branchId), retry: false,
});

/** Today's USD to LBP rate, readable by every seller. */
export const useSaleRate = () => useQuery({ queryKey: ['new-sale', 'rate'], queryFn: newSaleApi.rate, staleTime: 60_000 });

export const useSaleStock = (productIds: string[]) => useQuery({
  queryKey: ['new-sale', 'stock', [...productIds].sort().join(',')], queryFn: () => newSaleApi.stock(productIds), enabled: productIds.length > 0,
  // Adding a product keeps the figures of the lines already there.
  placeholderData: keepPreviousData,
});

/** Saves the sale; balances, boxes, stock and the bell refresh at once (M8). */
export function useCheckout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: newSaleApi.checkout,
    // A refused sale may have shown a deposit or a box as it was: show them as they are now.
    onError: () => { void client.invalidateQueries({ queryKey: ['treasury'] }); },
    onSuccess: () => Promise.all([
      salesOrderKeys.all, ['financial-ledger'], ['customers'], ['treasury'], ['receivables'], ['reports'], ['dashboard'], ['debts'],
      ['customer-activity'], ['inventory'], ['products'], ['notifications'], ['new-sale'], ['stock-transfers'],
    ].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}
