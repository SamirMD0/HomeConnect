import { api } from '../../services/api';

export type NotificationKind =
  | 'ACTION_APPLIED' | 'ACTION_REFUSED' | 'ACTION_FAILED'
  | 'RETURN_APPROVED' | 'RETURN_REJECTED'
  | 'TRANSFER_RECEIVED' | 'TRANSFER_CANCELLED'
  | 'PAYMENT_RECORDED'
  | 'HANDOVER_WAITING' | 'HANDOVER_CONFIRMED' | 'HANDOVER_REJECTED'
  | 'PRINT_DONE' | 'PRINT_DISMISSED'
  | 'STOCK_MISSING_REPORTED' | 'STOCK_EXCEPTION_UPDATED'
  | 'NEW_PHONE' | 'REPAIR_CREATED' | 'CUSTOMER_CREATED';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  amount: string | null;
  currency: string | null;
  branchId: string | null;
  entityType: string | null;
  entityId: string | null;
  route: string | null;
  createdAt: string;
  readAt: string | null;
}

export type ActivityKind = 'service' | 'customer_payment' | 'customer_debt' | 'supplier_payment' | 'supplier_debt';
export type ActivityFilter = 'all' | ActivityKind;

export interface ActivityItem {
  id: string;
  kind: ActivityKind | 'other';
  module: string;
  action: string;
  entityId: string;
  title: string;
  amount?: string;
  currency?: string;
  occurredAt: string;
  actor: string;
  route: string;
  branchName?: string | null;
  branchId?: string | null;
}

export const ACTIVITY_FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'service', label: 'Service jobs' },
  { value: 'customer_payment', label: 'Customer payments' },
  { value: 'customer_debt', label: 'Customer debts' },
  { value: 'supplier_payment', label: 'Supplier payments' },
  { value: 'supplier_debt', label: 'Supplier debts' },
];

export const notificationsApi = {
  list: async (): Promise<{ items: AppNotification[]; unread: number }> => (await api.get('/notifications', { params: { limit: 50 } })).data.data,
  unreadCount: async (): Promise<number> => (await api.get('/notifications/unread-count')).data.data.unread,
  markRead: async (id: string): Promise<{ unread: number }> => (await api.post(`/notifications/${id}/read`, {})).data.data,
  markAllRead: async (): Promise<{ unread: number }> => (await api.post('/notifications/read-all', {})).data.data,
  activity: async (type: ActivityFilter, limit = 30): Promise<ActivityItem[]> =>
    (await api.get('/dashboard/activity', { params: { limit, ...(type === 'all' ? {} : { type }) } })).data.data.data.items,
};
