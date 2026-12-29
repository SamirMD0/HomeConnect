import type { AxiosRequestConfig } from 'axios';
import { withBranchScope } from '../../branches/scope/branch-scope-store';

/** A report with its own branch choice sends it; otherwise the app's choice applies. */
export const branchRead = <T extends AxiosRequestConfig>(branchId: string | undefined, config: T): AxiosRequestConfig =>
  branchId ? withBranchScope(branchId, config) : config;
