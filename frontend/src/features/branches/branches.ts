import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  assignedUserCount?: number;
}
export interface BranchInput {
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
}
export const branchesApi = {
  list: async (): Promise<Branch[]> => (await api.get('/branches')).data.data,
  accessible: async (): Promise<Branch[]> => (await api.get('/branches/accessible')).data.data,
  create: async (input: BranchInput): Promise<Branch> => (await api.post('/branches', input)).data.data,
  update: async (id: string, input: Partial<BranchInput>): Promise<Branch> =>
    (await api.patch(`/branches/${id}`, input)).data.data,

};

const keys = { all: ['branches'] as const };

export const useBranches = () => useQuery({ queryKey: keys.all, queryFn: branchesApi.list });

export const useBranchMutation = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (command: { id?: string; input: Partial<BranchInput> }) =>
      command.id ? branchesApi.update(command.id, command.input) : branchesApi.create(command.input as BranchInput),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.all }),
  });
};

export function branchErrorMessage(error: unknown, fallback: string): string {
  const response = (error as { response?: { data?: { error?: { message?: string }; message?: string } } })?.response;
  return response?.data?.error?.message || response?.data?.message || fallback;
}
