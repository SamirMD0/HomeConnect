import { randomUUID } from 'node:crypto';
import { Role } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { isIsolatedTestDatabase } from '../../test/database';
import { PrintJobsService } from './print-jobs.service';
import type { BranchScope } from '../branches/branch-scope';

const enabled = process.env.RUN_SYNC_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const marker = randomUUID().slice(0, 8);
const users = { ADMIN: randomUUID(), EMPLOYEE: randomUUID() };
let branchA = '';
let branchB = '';
const products: string[] = [];
const scopeOf = (...branchIds: string[]): BranchScope => ({ mode: branchIds.length > 1 ? 'all' : 'single', branchIds });
const employee = { userId: users.EMPLOYEE, role: 'EMPLOYEE' };
const admin = { userId: users.ADMIN, role: 'ADMIN' };
const request = (over: Record<string, unknown> = {}) => ({ kind: 'PRICING_CARD' as const, productIds: products.slice(0, 2), copies: 2, idempotencyKey: `m6-${marker}-${randomUUID()}`, ...over });

(enabled ? describe : describe.skip)('the phone print queue, on an isolated database', () => {
  beforeAll(async () => {
    for (const [role, id] of Object.entries(users))
      await prisma.user.create({ data: { id, username: `pj_${role}_${marker}`, fullName: `Print ${role}`, password: 'x', role: role as Role } });
    branchA = (await prisma.branch.create({ data: { code: `PA_${marker}`, name: `Print A ${marker}`, createdById: users.ADMIN } })).id;
    branchB = (await prisma.branch.create({ data: { code: `PB_${marker}`, name: `Print B ${marker}`, createdById: users.ADMIN } })).id;
    for (let i = 0; i < 3; i += 1)
      products.push((await prisma.product.create({ data: { sku: `PJ-${marker}-${i}`, name: `Print product ${i}`, model: 'PJ', price: 10 + i, priceCurrency: 'USD', createdById: users.ADMIN } })).id);
  }, 60000);

  // Older suites need exactly one active fixture branch, so retire ours (rows are kept).
  afterAll(async () => {
    await prisma.branch.updateMany({ where: { id: { in: [branchA, branchB].filter(Boolean) } }, data: { isActive: false } });
  });

  it('any signed-in role queues a request in the branch it works in, once per repeat key', async () => {
    const input = request();
    const first = await PrintJobsService.create(input, employee, scopeOf(branchA));
    expect(first).toMatchObject({ replayed: false, job: { status: 'WAITING', kind: 'PRICING_CARD', copies: 2, branch: { id: branchA }, requestedBy: { id: users.EMPLOYEE } } });
    expect(first.job.items).toHaveLength(2);
    const again = await PrintJobsService.create(input, employee, scopeOf(branchA));
    expect(again).toMatchObject({ replayed: true, job: { id: first.job.id } });
    expect(await prisma.printJob.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(1);
    await expect(PrintJobsService.create({ ...input, copies: 3 }, employee, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 409 });
    const byAdmin = await PrintJobsService.create(request({ kind: 'LABEL' }), admin, scopeOf(branchA));
    expect(byAdmin.job.kind).toBe('LABEL');
  });

  it('refuses unknown or archived products, bad copies and a template on a label', async () => {
    await expect(PrintJobsService.create(request({ productIds: [randomUUID()] }), employee, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 404 });
    await expect(PrintJobsService.create(request({ copies: 21 }), employee, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 400 });
    await expect(PrintJobsService.create(request({ kind: 'LABEL', templateId: randomUUID() }), employee, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 400 });
    const archived = await prisma.product.create({ data: { sku: `PJ-${marker}-old`, name: 'Old', model: 'PJ', isActive: false, createdById: users.ADMIN } });
    await expect(PrintJobsService.create(request({ productIds: [archived.id] }), employee, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('keeps each branch to its own requests', async () => {
    const mine = (await PrintJobsService.create(request(), employee, scopeOf(branchA))).job;
    const theirs = (await PrintJobsService.create(request(), employee, scopeOf(branchB))).job;
    const listA = await PrintJobsService.list(scopeOf(branchA), { status: 'WAITING', page: 1, pageSize: 100 });
    expect(listA.items.map((job) => job.id)).toContain(mine.id);
    expect(listA.items.map((job) => job.id)).not.toContain(theirs.id);
    expect((await PrintJobsService.summary(scopeOf(branchA))).waiting).toBe(listA.total);
    await expect(PrintJobsService.get(theirs.id, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 404 });
    await expect(PrintJobsService.markPrinted(theirs.id, admin, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 404 });
    await expect(PrintJobsService.dismiss(theirs.id, {}, admin, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 404 });
    expect((await PrintJobsService.list(scopeOf(branchA, branchB), { status: 'WAITING', page: 1, pageSize: 100 })).items.map((job) => job.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]));
  });

  it('printing stores the price on each card once, and a repeat or a dismissal after it changes nothing', async () => {
    const job = (await PrintJobsService.create(request({ productIds: products }), employee, scopeOf(branchA))).job;
    const printed = await PrintJobsService.markPrinted(job.id, admin, scopeOf(branchA));
    expect(printed).toMatchObject({ status: 'PRINTED', printedBy: { id: users.ADMIN } });
    const items = await prisma.printJobItem.findMany({ where: { jobId: job.id } });
    expect(items).toHaveLength(3);
    for (const item of items) expect(item).toMatchObject({ printedCurrency: 'USD' });
    expect(items.every((item) => item.printedPrice !== null)).toBe(true);
    const again = await PrintJobsService.markPrinted(job.id, admin, scopeOf(branchA));
    expect(again.printedAt).toEqual(printed.printedAt);
    await expect(PrintJobsService.dismiss(job.id, {}, admin, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('dismissing keeps the reason, is repeat safe and cannot be printed afterwards', async () => {
    const job = (await PrintJobsService.create(request(), employee, scopeOf(branchA))).job;
    const done = await PrintJobsService.dismiss(job.id, { reason: ' Not needed ' }, admin, scopeOf(branchA));
    expect(done).toMatchObject({ status: 'DISMISSED', dismissReason: 'Not needed', dismissedBy: { id: users.ADMIN } });
    expect((await PrintJobsService.dismiss(job.id, {}, admin, scopeOf(branchA))).dismissedAt).toEqual(done.dismissedAt);
    await expect(PrintJobsService.markPrinted(job.id, admin, scopeOf(branchA))).rejects.toMatchObject({ statusCode: 409 });
  });
});
