import { z } from 'zod';
import { Role } from '@prisma/client';
import { databaseUuidSchema } from './database-uuid';

const fullName = z.string().trim().min(2, 'Full name must be at least 2 characters').max(200);
const branchIds = z.array(databaseUuidSchema()).max(100);

export const createUserSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(200),
  fullName,
  role: z.nativeEnum(Role),
  branchIds: branchIds.optional(),
});

/** Passwords are only ever chosen by their owner, so none is accepted here. */
export const updateUserSchema = z.object({
  fullName: fullName.optional(),
  role: z.nativeEnum(Role).optional(),
  isActive: z.boolean().optional(),
  branchIds: branchIds.optional(),
  isSuperAdmin: z.boolean().optional(),
});
