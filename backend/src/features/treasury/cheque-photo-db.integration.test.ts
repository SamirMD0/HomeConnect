import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { getChequePhoto, storeChequePhoto } from './cheque-photo';
import { app } from '../../app';

vi.unmock('../../lib/user-session-status');

describe.runIf(treasuryDbEnabled)('cheque front and back photos', () => {
  let f: TreasuryFixture, chequeId: string, otherEmployeeId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture(); vi.stubEnv('RECEIPT_STORAGE', 'db');
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic cheque photo customer', phone: randomUUID(), createdBy: f.admin.id } });
    const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: customer.id, description: 'Cheque photo debt', originalAmount: '120',
      baseOriginalAmount: '120', dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    // The employee records the cheque, as a phone does through the worker.
    await DebtsService.recordDebtPayment(debt.id, { amount: '120', currency: 'USD', paymentDate: today(), paymentMethod: 'CHECK', idempotencyKey: randomUUID(),
      cheque: { number: `P-${randomUUID()}`, bankName: 'Synthetic Bank', partyName: 'Synthetic drawer', issueDate: today(), dueDate: today() } },
    { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    chequeId = (await f.db.cheque.findFirstOrThrow({ where: { customerId: customer.id } })).id;
    const other = await f.db.user.create({ data: { username: `cheque_photo_other_${randomUUID()}`, fullName: 'Other employee', password: 'unused synthetic account', role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: other.id, branchId: f.branch.id, grantedById: f.admin.id } });
    otherEmployeeId = other.id;
  }, 60000);
  afterEach(async () => {
    await f?.db.chequePhoto.deleteMany({ where: { chequeId } });
    if (otherEmployeeId) {
      await f?.db.userBranchAccess.deleteMany({ where: { userId: otherEmployeeId } });
      await f?.db.user.deleteMany({ where: { id: otherEmployeeId } });
    }
    await f?.close();
    vi.unstubAllEnvs();
  }, 60000);
  const image = (text: string) => Buffer.from(text);

  it('lets the recorder attach each side once and answers a repeat with CHEQUE_PHOTO_EXISTS', async () => {
    const front = await storeChequePhoto({ chequeId, userId: f.employee.id, side: 'FRONT', mime: 'image/jpeg', bytes: image('front bytes') }, f.scope);
    await storeChequePhoto({ chequeId, userId: f.employee.id, side: 'BACK', mime: 'image/jpeg', bytes: image('back bytes') }, f.scope);
    await expect(storeChequePhoto({ chequeId, userId: f.employee.id, side: 'FRONT', mime: 'image/jpeg', bytes: image('again') }, f.scope))
      .rejects.toMatchObject({ statusCode: 409, code: 'CHEQUE_PHOTO_EXISTS' });
    await expect(storeChequePhoto({ chequeId, userId: f.admin.id, side: 'BACK', mime: 'image/jpeg', bytes: image('again') }, f.scope))
      .rejects.toMatchObject({ code: 'CHEQUE_PHOTO_EXISTS' });
    const read = await getChequePhoto(chequeId, 'FRONT', f.admin.id, f.scope);
    expect([read.photo.id, read.photo.mime, read.bytes.toString()]).toEqual([front.id, 'image/jpeg', 'front bytes']);
    expect((await getChequePhoto(chequeId, 'BACK', f.admin.id, f.scope)).bytes.toString()).toBe('back bytes');
    expect(await f.db.chequePhoto.count({ where: { chequeId } })).toBe(2);
  });

  it('refuses another employee, a foreign branch, a non-image, and staff viewing the register', async () => {
    await expect(storeChequePhoto({ chequeId, userId: otherEmployeeId, side: 'FRONT', mime: 'image/jpeg', bytes: image('x') }, f.scope))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storeChequePhoto({ chequeId, userId: f.admin.id, side: 'FRONT', mime: 'image/jpeg', bytes: image('x') },
      { mode: 'single', branchIds: [f.foreignBranch.id] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storeChequePhoto({ chequeId, userId: f.employee.id, side: 'FRONT', mime: 'text/html', bytes: image('x') }, f.scope)).rejects.toThrow(/image|JPEG/i);
    await expect(storeChequePhoto({ chequeId, userId: f.employee.id, side: 'FRONT', mime: 'image/jpeg', bytes: image('x') },
      { mode: 'all', branchIds: [f.branch.id] })).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
    // An admin attaches on the PC too.
    await storeChequePhoto({ chequeId, userId: f.admin.id, side: 'FRONT', mime: 'image/png', bytes: image('admin front') }, f.scope);
    await expect(getChequePhoto(chequeId, 'FRONT', f.employee.id, f.scope)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(getChequePhoto(chequeId, 'FRONT', f.admin.id, { mode: 'single', branchIds: [f.foreignBranch.id] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(getChequePhoto(chequeId, 'BACK', f.admin.id, f.scope)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lists which sides exist on the cheque register', async () => {
    await storeChequePhoto({ chequeId, userId: f.employee.id, side: 'BACK', mime: 'image/jpeg', bytes: image('back') }, f.scope);
    const row = await f.db.cheque.findUniqueOrThrow({ where: { id: chequeId }, include: { photos: { select: { side: true } } } });
    expect(row.photos).toEqual([{ side: 'BACK' }]);
  });

  it('serves the routes: 201 then 409 CHEQUE_PHOTO_EXISTS for the recorder, 403 viewing as staff, image for the admin', async () => {
    const auth = (user: { id: string; role: string }, branch = f.branch.id) => ({
      Authorization: `Bearer ${jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!)}`, 'X-Branch-Scope': branch });
    const upload = (side: string, user: { id: string; role: string } = f.employee, branch = f.branch.id) =>
      request(app).post(`/api/v1/treasury/cheques/${chequeId}/photo?side=${side}`).set(auth(user, branch)).set('Content-Type', 'image/jpeg').send(image(`${side} bytes`));
    expect((await upload('front')).status).toBe(201);
    const again = await upload('front');
    expect([again.status, again.body.error?.code]).toEqual([409, 'CHEQUE_PHOTO_EXISTS']);
    expect((await upload('sideways')).status).toBe(400);
    expect((await upload('back', f.admin, f.foreignBranch.id)).status).toBe(404);
    expect((await request(app).get(`/api/v1/treasury/cheques/${chequeId}/photo?side=front`).set(auth(f.employee))).status).toBe(403);
    const shown = await request(app).get(`/api/v1/treasury/cheques/${chequeId}/photo?side=front`).set(auth(f.admin)).buffer(true)
      .parse((res, done) => { const parts: Buffer[] = []; res.on('data', (chunk: Buffer) => parts.push(chunk)); res.on('end', () => done(null, Buffer.concat(parts))); });
    expect([shown.status, shown.headers['content-type'], (shown.body as Buffer).toString()]).toEqual([200, 'image/jpeg', 'front bytes']);
    const listed = await request(app).get(`/api/v1/treasury/cheques/${chequeId}`).set(auth(f.admin));
    expect(listed.body.data.photos).toEqual([{ side: 'FRONT' }]);
  });
});
