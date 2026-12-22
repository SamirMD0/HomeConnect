import { databaseUuidSchema } from './database-uuid';
import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

export const setupSchema = z.object({
  username: z.string().min(3, 'Username must be at least 3 characters').max(200),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  fullName: z.string().min(2, 'Full name must be at least 2 characters').max(200),
});

export const activateSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(200),
  code: z.string().min(1, 'Code is required').max(40),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

export const chooseSuperAdminSchema = z.object({
  userId: databaseUuidSchema(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});
