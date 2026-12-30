import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { ServiceJobsService } from './service-jobs.service';
import { getServiceJobPhoto, listServiceJobPhotos, serviceJobPhotoCounts, storeServiceJobPhoto } from './service-job-photos';
import { app } from '../../../app';

vi.unmock('../../../lib/user-session-status');

describe.runIf(treasuryDbEnabled)('service job photos and repeat-safe create', () => {
  let f: TreasuryFixture, jobId: string, customerId: string;
  const context = { requestId: null, ipAddress: null };
  const image = (text: string) => Buffer.from(text);
  beforeEach(async () => {
    f = await treasuryFixture(); vi.stubEnv('RECEIPT_STORAGE', 'db');
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic repair customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
    const job = await ServiceJobsService.create({ customerId, manualProductName: 'Synthetic washer', requestType: 'WORKSHOP_DROP_OFF',
      issueDescription: 'Does not spin', serviceCreatedDate: todayInBusinessTimezone(), warrantyStatus: 'UNKNOWN', status: 'RECEIVED' },
    { userId: f.employee.id, role: 'EMPLOYEE' }, context, f.scope);
    jobId = job.id;
  }, 60000);
  afterEach(async () => {
    const jobs = await f?.db.serviceJob.findMany({ where: { customerId }, select: { id: true } }) ?? [];
    await f?.db.serviceJobPhoto.deleteMany({ where: { serviceJobId: { in: jobs.map((job) => job.id) } } });
    await f?.db.serviceAudit.deleteMany({ where: { serviceJobId: { in: jobs.map((job) => job.id) } } });
    await f?.db.serviceJob.deleteMany({ where: { customerId } });
    await f?.db.customer.deleteMany({ where: { id: customerId } });
    await f?.close();
    vi.unstubAllEnvs();
  }, 60000);

  it('keeps several photos per stage, counts them, and answers a repeated key with the first photo', async () => {
    const first = await storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('one'), clientKey: 'action-key-0001' }, f.scope);
    await storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('two'), clientKey: null }, f.scope);
    await storeServiceJobPhoto({ serviceJobId: jobId, userId: f.admin.id, stage: 'DELIVERY', mime: 'image/png', bytes: image('three'), clientKey: null }, f.scope);
    const again = await storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('one again'), clientKey: 'action-key-0001' }, f.scope);
    expect(first.repeated).toBe(false);
    expect([again.repeated, again.photo.id]).toEqual([true, first.photo.id]);
    expect(await serviceJobPhotoCounts(jobId)).toEqual({ intake: 2, delivery: 1 });
    expect((await listServiceJobPhotos(jobId, f.scope)).map((photo) => photo.stage)).toEqual(['INTAKE', 'INTAKE', 'DELIVERY']);
    expect((await getServiceJobPhoto(jobId, first.photo.id, f.scope)).bytes.toString()).toBe('one');
  });

  it('refuses a foreign branch, an all-branches write, a non-image, and a key reused on another job', async () => {
    await expect(storeServiceJobPhoto({ serviceJobId: jobId, userId: f.admin.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('x'), clientKey: null },
      { mode: 'single', branchIds: [f.foreignBranch.id] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('x'), clientKey: null },
      { mode: 'all', branchIds: [f.branch.id, f.foreignBranch.id] })).rejects.toMatchObject({ statusCode: 409 });
    await expect(storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'text/html', bytes: image('x'), clientKey: null }, f.scope))
      .rejects.toThrow(/JPEG/);
    await expect(listServiceJobPhotos(jobId, { mode: 'single', branchIds: [f.foreignBranch.id] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const other = await ServiceJobsService.create({ customerId, manualProductName: 'Synthetic fridge', requestType: 'WORKSHOP_DROP_OFF',
      issueDescription: 'Not cooling', serviceCreatedDate: todayInBusinessTimezone(), warrantyStatus: 'UNKNOWN', status: 'RECEIVED' },
    { userId: f.employee.id, role: 'EMPLOYEE' }, context, f.scope);
    await storeServiceJobPhoto({ serviceJobId: jobId, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('a'), clientKey: 'shared-key-0001' }, f.scope);
    await expect(storeServiceJobPhoto({ serviceJobId: other.id, userId: f.employee.id, stage: 'INTAKE', mime: 'image/jpeg', bytes: image('b'), clientKey: 'shared-key-0001' }, f.scope))
      .rejects.toMatchObject({ statusCode: 409, code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('serves the routes: 201, then 200 for the same X-Photo-Key, 404 in a foreign branch, the image bytes to staff', async () => {
    const auth = (user: { id: string; role: string }, branch = f.branch.id) => ({
      Authorization: `Bearer ${jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!)}`, 'X-Branch-Scope': branch });
    const upload = (stage: string, key?: string, user: { id: string; role: string } = f.employee, branch = f.branch.id) => {
      const call = request(app).post(`/api/v1/service-jobs/${jobId}/photos?stage=${stage}`).set(auth(user, branch)).set('Content-Type', 'image/jpeg');
      return (key ? call.set('X-Photo-Key', key) : call).send(image(`${stage} bytes`));
    };
    const created = await upload('intake', 'route-key-0001');
    expect(created.status).toBe(201);
    const repeat = await upload('intake', 'route-key-0001');
    expect([repeat.status, repeat.body.data.id, repeat.body.data.repeated]).toEqual([200, created.body.data.id, true]);
    expect((await upload('sideways')).status).toBe(400);
    expect((await upload('intake', 'bad key!')).status).toBe(400);
    expect((await upload('delivery', undefined, f.admin, f.foreignBranch.id)).status).toBe(404);
    expect((await upload('delivery', undefined, f.accountant)).status).toBe(201);
    const listed = await request(app).get(`/api/v1/service-jobs/${jobId}/photos`).set(auth(f.employee));
    expect(listed.body.data.map((photo: { stage: string }) => photo.stage)).toEqual(['INTAKE', 'DELIVERY']);
    const shown = await request(app).get(`/api/v1/service-jobs/${jobId}/photos/${created.body.data.id}`).set(auth(f.employee)).buffer(true)
      .parse((res, done) => { const parts: Buffer[] = []; res.on('data', (chunk: Buffer) => parts.push(chunk)); res.on('end', () => done(null, Buffer.concat(parts))); });
    expect([shown.status, shown.headers['content-type'], (shown.body as Buffer).toString()]).toEqual([200, 'image/jpeg', 'intake bytes']);
    expect((await request(app).get(`/api/v1/service-jobs/${jobId}/photos/${created.body.data.id}`).set(auth(f.admin, f.foreignBranch.id))).status).toBe(404);
  });

  it('lets staff hand back a job ready for pickup in their branch, never one in another branch', async () => {
    const auth = (user: { id: string; role: string }, branch = f.branch.id) => ({
      Authorization: `Bearer ${jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!)}`, 'X-Branch-Scope': branch });
    const move = (id: string, body: object, user: { id: string; role: string } = f.employee, branch = f.branch.id) =>
      request(app).post(`/api/v1/service-jobs/${id}/status`).set(auth(user, branch)).send(body);
    const today = todayInBusinessTimezone();
    const handBack = { status: 'DELIVERED_TO_CUSTOMER', returnedToCustomerDate: today };
    expect((await move(jobId, handBack)).status).toBe(403);
    expect((await move(jobId, { status: 'READY_FOR_PICKUP' })).status).toBe(200);
    // Elsewhere in the branch nothing changes for staff: no exchange, no final price, no cancel.
    expect((await move(jobId, { status: 'PRODUCT_EXCHANGE', returnedToCustomerDate: today })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/service-jobs/${jobId}`).set(auth(f.employee)).send({ finalPrice: '30.00' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/service-jobs/${jobId}/cancel`).set(auth(f.employee)).send({})).status).toBe(403);
    const foreignCustomer = await f.db.customer.create({ data: { branchId: f.foreignBranch.id, name: 'Synthetic other customer', phone: randomUUID(), createdBy: f.admin.id } });
    const foreign = await ServiceJobsService.create({ customerId: foreignCustomer.id, manualProductName: 'Synthetic oven', requestType: 'WORKSHOP_DROP_OFF',
      issueDescription: 'No heat', serviceCreatedDate: today, warrantyStatus: 'UNKNOWN', status: 'RECEIVED' },
    { userId: f.admin.id, role: 'ADMIN' }, context, { mode: 'single', branchIds: [f.foreignBranch.id] });
    await f.db.serviceJob.update({ where: { id: foreign.id }, data: { status: 'READY_FOR_PICKUP' } });
    try {
      expect((await move(foreign.id, handBack)).status).toBe(404);
      expect((await move(foreign.id, handBack, f.employee, f.foreignBranch.id)).status).toBe(403);
      expect((await f.db.serviceJob.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe('READY_FOR_PICKUP');
    } finally {
      await f.db.serviceAudit.deleteMany({ where: { serviceJobId: foreign.id } });
      await f.db.serviceJob.delete({ where: { id: foreign.id } });
      await f.db.customer.delete({ where: { id: foreignCustomer.id } });
    }
    const done = await move(jobId, handBack, f.accountant);
    expect(done.status).toBe(200);
    const job = await f.db.serviceJob.findUniqueOrThrow({ where: { id: jobId } });
    expect([job.status, job.returnedToCustomerDate?.toISOString().slice(0, 10), job.updatedById, job.finalPrice]).toEqual(['DELIVERED_TO_CUSTOMER', today, f.accountant.id, null]);
    const audit = await f.db.serviceAudit.findFirstOrThrow({ where: { serviceJobId: jobId, action: 'CHANGE_STATUS' }, orderBy: { changedAt: 'desc' } });
    expect([audit.changedById, audit.afterValues]).toEqual([f.accountant.id, { status: 'DELIVERED_TO_CUSTOMER', returnedToCustomerDate: today }]);
  });

  it('returns the first job for a repeated create key and refuses the key for anyone else', async () => {
    const input = { customerId, manualProductName: 'Synthetic TV', requestType: 'WORKSHOP_DROP_OFF' as const, issueDescription: 'No picture',
      serialNumber: 'SN-123', accessoriesReceived: 'Remote', serviceCreatedDate: todayInBusinessTimezone(), warrantyStatus: 'UNKNOWN' as const,
      status: 'RECEIVED' as const, idempotencyKey: `action-${randomUUID()}` };
    const first = await ServiceJobsService.create(input, { userId: f.employee.id, role: 'EMPLOYEE' }, context, f.scope);
    const again = await ServiceJobsService.create(input, { userId: f.employee.id, role: 'EMPLOYEE' }, context, f.scope);
    expect([again.id, again.jobNumber, again.serialNumber, again.accessoriesReceived]).toEqual([first.id, first.jobNumber, 'SN-123', 'Remote']);
    await expect(ServiceJobsService.create(input, { userId: f.admin.id, role: 'ADMIN' }, context, f.scope)).rejects.toMatchObject({ statusCode: 409, code: 'IDEMPOTENCY_CONFLICT' });
    expect(await f.db.serviceJob.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(1);
  });
});
