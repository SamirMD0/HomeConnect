import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';

export type AccountRole = 'ADMIN' | 'EMPLOYEE' | 'ACCOUNTANT';

export interface Account {
  id: string;
  username: string;
  fullName: string;
  role: AccountRole;
  isActive: boolean;
  isSuperAdmin: boolean;
  status: 'WAITING' | 'ACTIVE' | 'DEACTIVATED';
  codeState: 'NONE' | 'PENDING' | 'EXPIRED' | 'CANCELLED';
  branches: Array<{ id: string; name: string }>;
}

/** Shown once. Keep it in component state only: never in storage or the query cache. */
export interface IssuedCode {
  user: Account;
  code: string;
  expiresAt: string;
}

export interface AccountChanges {
  fullName?: string;
  role?: AccountRole;
  isActive?: boolean;
  isSuperAdmin?: boolean;
  branchIds?: string[];
}

export const accountsApi = {
  list: async (): Promise<Account[]> => (await api.get('/users')).data.data,
  create: async (input: {
    fullName: string;
    username: string;
    role: AccountRole;
    branchIds: string[];
  }): Promise<IssuedCode> => (await api.post('/users', input)).data.data,
  update: async (id: string, changes: AccountChanges): Promise<Account> =>
    (await api.put(`/users/${id}`, changes)).data.data,
  issueCode: async (id: string): Promise<IssuedCode> =>
    (await api.post(`/users/${id}/code`)).data.data,
};

export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: accountsApi.list });

export const useRefreshAccounts = () => {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['accounts'] }),
      client.invalidateQueries({ queryKey: ['branches'] }),
    ]);
};

export const ROLE_LABELS: Record<AccountRole, string> = {
  ADMIN: 'Admin',
  ACCOUNTANT: 'Accountant',
  EMPLOYEE: 'Employee',
};

export function codeMessage(issued: IssuedCode): string {
  const until = new Date(issued.expiresAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return [
    `Name: ${issued.user.fullName}`,
    `Username: ${issued.user.username}`,
    `Code: ${issued.code}`,
    `Valid until: ${until}`,
    'Open Home Connect and choose Use a code',
  ].join('\n');
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  const response = (error as { response?: { data?: { error?: { message?: string } } } })?.response;
  return response?.data?.error?.message || fallback;
}
