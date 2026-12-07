import type { BranchScope } from '../../branches/branch-scope';
import { Role } from '@prisma/client';

export interface ServiceMutationUser {
  userId: string;
  role: Role | string;
}

export interface RequestContext {
  branchScope?: BranchScope;
  requestId?: string | null;
  ipAddress?: string | null;
}
