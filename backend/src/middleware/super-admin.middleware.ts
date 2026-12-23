import { Request, Response, NextFunction } from 'express';
import { assertSuperAdmin } from '../services/super-admin';

export const requireSuperAdmin = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    await assertSuperAdmin(req.user!.userId);
    next();
  } catch (error) {
    next(error);
  }
};
