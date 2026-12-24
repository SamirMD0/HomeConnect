import type { DepositFilter, DepositInvoice, DepositPage } from '@shared/deposits';
import type { AuthedClient } from '../api/hc-client';
import { lookupGet } from '../api/lookup-http';

/** Away these are answered from the customers saved on the phone; on the shop Wi-Fi, by the PC. */
export const listDeposits = (client: AuthedClient, query: { status: DepositFilter; search?: string; customerId?: string; page: number }) =>
  lookupGet<DepositPage>(client, '/treasury/deposits', { ...query, pageSize: 25 });
export const depositInvoices = (client: AuthedClient, customerId: string) =>
  lookupGet<DepositInvoice[]>(client, '/treasury/deposits/invoices', { customerId });
