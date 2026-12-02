import { Role, SalesReturnRequestStatus, SalesReturnReviewStatus } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { dashboardCache } from '../../dashboard/shared/dashboard-cache';

/** What waits for an admin. Counted, never loaded, so it is right past the list limits. */
export async function returnsWaitingForAdmin(scope: BranchScope) {
  const [pendingRequests, awaitingReview] = await Promise.all([
    prisma.salesReturnRequest.count({ where: { status: SalesReturnRequestStatus.PENDING, salesOrder: scopeWhere(scope) } }),
    prisma.salesReturn.count({
      where: { ...scopeWhere(scope), processedByRole: Role.ACCOUNTANT, reversesReturnId: null, reviewStatus: SalesReturnReviewStatus.PENDING_REVIEW },
    }),
  ]);
  return { pendingRequests, awaitingReview, total: pendingRequests + awaitingReview };
}

/** Call after a return changes what waits, so the next dashboard load is current. */
export function refreshReturnAlerts(): void {
  dashboardCache.clear('alerts:');
}
