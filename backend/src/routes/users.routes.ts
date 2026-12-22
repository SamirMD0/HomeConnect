import { Router } from 'express';
import { UsersController } from '../controllers/users.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { requireSuperAdmin } from '../middleware/super-admin.middleware';
import { Role } from '@prisma/client';

export const usersRoutes = Router();

// Accounts belong to super admins alone.
usersRoutes.use(requireAuth);
usersRoutes.use(requireRole([Role.ADMIN]));
usersRoutes.use(requireSuperAdmin);

usersRoutes.get('/', UsersController.list);
usersRoutes.post('/', UsersController.create);
usersRoutes.get('/:id', UsersController.get);
usersRoutes.put('/:id', UsersController.update);
usersRoutes.post('/:id/code', UsersController.code);
usersRoutes.delete('/:id', UsersController.deactivate);
