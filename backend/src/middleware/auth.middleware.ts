import type { BranchScope } from '../features/branches/branch-scope';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthenticationError } from '../lib/errors';
import { requireSecretEnv } from '../lib/env';
import { requireActiveUserSession } from '../lib/user-session-status';
import { projectCostVisibility } from '../features/service/authorization/service-policy';

const JWT_SECRET = requireSecretEnv('JWT_SECRET');

// Extend Express Request interface to include user
declare global {
  namespace Express {
    interface Request {
      branchScope?: BranchScope;
      user?: {
        userId: string;
        role: string;
        /**
         * Set only in tokens the PC's own cloud worker signs for a paired
         * phone's action: the phone was unlocked with its PIN. Login tokens
         * never carry it.
         */
        pinConfirmed?: boolean;
      };
    }
  }
}

const ROLE_RANK: Record<string, number> = { EMPLOYEE: 0, ACCOUNTANT: 1, ADMIN: 2 };

/**
 * A token keeps the role it was issued with. Someone demoted since then works
 * with the role they have now; a promotion waits for the next sign-in.
 */
function lowerRole(tokenRole: string, currentRole: string): string {
  return (ROLE_RANK[currentRole] ?? 0) < (ROLE_RANK[tokenRole] ?? 0) ? currentRole : tokenRole;
}

export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AuthenticationError('Missing or invalid authorization header'));
  }

  const token = authHeader.split(' ')[1];

  let decoded: { userId: string; role: string };
  try {
    decoded = jwt.verify(token, JWT_SECRET) as { userId: string; role: string; pinConfirmed?: boolean };
  } catch {
    return next(new AuthenticationError('Invalid or expired token'));
  }

  try {
    const current = await requireActiveUserSession(decoded.userId, {fresh: decoded.role === 'ADMIN'});
    req.user = { ...decoded, role: lowerRole(decoded.role, current.role) };
    if (!res.locals.costVisibilityApplied) {
      res.locals.costVisibilityApplied = true;
      const json = res.json;
      res.json = function (body) { return json.call(this, projectCostVisibility(body, req.user?.role)); };
    }
    return next();
  } catch (error) {
    return next(error);
  }
};
