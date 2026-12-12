import { Role } from '@prisma/client';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/role.middleware';
import { validate } from '../../middleware/validate.middleware';
import { applyDefaultToAllProducts, setDefaultTaxProfile, taxSettings } from './tax-settings.service';

export const setDefaultTaxProfileSchema = z.object({ taxProfileId: z.string().uuid() }).strict();
export const applyDefaultToProductsSchema = z.object({ expectedCount: z.number().int().nonnegative() }).strict();

const handle = (work: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await work(req) }); } catch (error) { next(error); }
};

export const taxSettingsRoutes = Router();
taxSettingsRoutes.use(requireRole([Role.ADMIN]));
taxSettingsRoutes.get('/', handle(() => taxSettings()));
taxSettingsRoutes.put('/default', validate(setDefaultTaxProfileSchema), handle(req => setDefaultTaxProfile({ taxProfileId: req.body.taxProfileId, userId: req.user!.userId })));
taxSettingsRoutes.post('/products/apply-default', validate(applyDefaultToProductsSchema), handle(req => applyDefaultToAllProducts({ expectedCount: req.body.expectedCount, userId: req.user!.userId })));
