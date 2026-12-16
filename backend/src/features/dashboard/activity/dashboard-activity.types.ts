export type DashboardActivityModule = 'customers' | 'payments' | 'debts' | 'suppliers' | 'service' | 'products' | 'pricing';

/** The bell's "Recent activity" filter (M8). 'other' rows show only under "all". */
export const ACTIVITY_KINDS = ['service', 'customer_payment', 'customer_debt', 'supplier_payment', 'supplier_debt'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface DashboardActivityItem {
  id: string;
  module: DashboardActivityModule;
  kind: ActivityKind | 'other';
  branchId?: string | null;
  branchName?: string | null;
  currency?: string;
  action: string;
  entityId: string;
  title: string;
  amount?: string;
  occurredAt: string;
  actor: string;
  route: string;
}

export interface DashboardActivityData {
  items: DashboardActivityItem[];
}

