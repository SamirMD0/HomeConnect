import { Router } from 'express';
import { Role } from '@prisma/client';
import { requireRole } from '../middleware/role.middleware';
import { AuthController } from '../controllers/auth.controller';
import { rateLimit } from '../features/scanner/scanner-rate-limit';
import { requireAuth } from '../middleware/auth.middleware';

export const authRoutes = Router();
const loginLimiter = rateLimit({ name: 'auth:login', limit: 10, windowMs: 15 * 60_000 });
const activateLimiter = rateLimit({ name: 'auth:activate', limit: 10, windowMs: 15 * 60_000 });
const refreshLimiter = rateLimit({ name: 'auth:refresh', limit: 30, windowMs: 5 * 60_000 });

authRoutes.get('/setup/status', AuthController.setupStatus);
authRoutes.post('/setup', AuthController.setup);
authRoutes.post('/login', loginLimiter, AuthController.login);
authRoutes.post('/activate', activateLimiter, AuthController.activate);
authRoutes.post('/logout', AuthController.logout);
authRoutes.post('/refresh', refreshLimiter, AuthController.refresh);
authRoutes.get('/me', requireAuth, AuthController.me);
authRoutes.put('/password', requireAuth, AuthController.changePassword);
// Only while nobody is super admin.
authRoutes.get('/super-admin', requireAuth, requireRole([Role.ADMIN]), AuthController.superAdminCandidates);
authRoutes.post('/super-admin', requireAuth, requireRole([Role.ADMIN]), AuthController.chooseSuperAdmin);
