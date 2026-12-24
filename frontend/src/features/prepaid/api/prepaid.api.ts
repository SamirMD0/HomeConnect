import { api } from '../../../services/api';
import {
  ConvertPrepaidPayload,
  DeliverPrepaidPayload,
  PrepaidDetailResponse,
  PrepaidPurchase,
  RevertPrepaidDeliveryPayload,
} from '../types/prepaid.types';

export const prepaidApi = {
  getPrepaidPurchase: async (id: string): Promise<PrepaidPurchase> => {
    const response = await api.get<PrepaidDetailResponse>(`/prepaid-purchases/${id}`);
    return response.data.data;
  },

  deliver: async (id: string, payload: DeliverPrepaidPayload): Promise<PrepaidPurchase> => {
    const response = await api.post<PrepaidDetailResponse>(
      `/prepaid-purchases/${id}/deliver`,
      payload
    );
    return response.data.data;
  },

  convert: async (id: string, payload: ConvertPrepaidPayload): Promise<PrepaidPurchase> => {
    const response = await api.post<PrepaidDetailResponse>(
      `/prepaid-purchases/${id}/convert`,
      payload
    );
    return response.data.data;
  },

  revertDelivery: async (
    id: string,
    payload: RevertPrepaidDeliveryPayload
  ): Promise<PrepaidPurchase> => {
    const response = await api.post<PrepaidDetailResponse>(
      `/prepaid-purchases/${id}/revert-delivery`,
      payload
    );
    return response.data.data;
  },
};
