import { randomUUID } from 'node:crypto';
import { Role } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { ProductsService } from './products.service';

const enabled = process.env.RUN_SYNC_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const marker = randomUUID();
const users = { ADMIN: randomUUID(), ACCOUNTANT: randomUUID(), EMPLOYEE: randomUUID() };
const create = (role: Role, name: string) =>
  ProductsService.create({ name, model: 'Role test' }, { userId: users[role], role }, { requestId: marker, ipAddress: '127.0.0.1' });

(enabled ? describe : describe.skip)('who may add a product, on an isolated database', () => {
  beforeAll(async () => {
    for (const [role, id] of Object.entries(users))
      await prisma.user.create({ data: { id, username: `create_${role}_${marker}`, fullName: `Create ${role}`, password: 'x', role: role as Role } });
  }, 30000);

  it('admins and accountants create; an employee is refused and nothing is saved', async () => {
    for (const role of [Role.ADMIN, Role.ACCOUNTANT]) {
      const product = await create(role, `${role} ${marker}`);
      expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ createdById: users[role] });
    }
    await expect(create(Role.EMPLOYEE, `EMPLOYEE ${marker}`)).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.product.findFirst({ where: { name: `EMPLOYEE ${marker}` } })).toBeNull();
  });
});
