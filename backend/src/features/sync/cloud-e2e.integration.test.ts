import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { cloudE2eEnabled } from '../../test/cloud-e2e-databases';
import { projectCustomerAdvances } from '../../../../shared/customer-advance-projection';
vi.unmock('../../lib/user-session-status');

const enabled = cloudE2eEnabled();
// Dynamic imports keep the Node-only harness and independent relay out of the PC build graph.
const root = process.cwd(),
  phonePath = resolve(root, 'Mobile Scanner/src/offline/testing/cloud-phone.ts'),
  relayPath = resolve(root, 'backend/src/relay');
const nativeFetch = globalThis.fetch,
  origin = 'https://cloud-e2e.invalid';
type Modules = Record<string, any>;
type Metric = { scenario: string; requests: number; bytesIn: number; bytesOut: number };
(enabled ? describe : describe.skip).sequential(
  'whole cloud chain on disposable PC and relay databases',
  () => {
    let pc: PrismaClient,
      relayDb: any,
      pcServer: Server,
      relayServer: Server,
      relayApp: express.Express,
      worker: Modules,
      phoneModule: Modules;
    let pairing: Modules,
      phone: any,
      staffPhone: any,
      restorePhone: any,
      branchId: string,
      debtId: string,
      pcUrl: string,
      relayUrl: string;
    const userId = randomUUID(),
      staffId = randomUUID(),
      customerId = randomUUID(),
      supplierId = randomUUID(),
      productId = randomUUID();
    const secret = randomBytes(32).toString('hex'),
      date = new Date().toISOString().slice(0, 10),
      metrics: Metric[] = [];
    const original = {
      DATABASE_URL: process.env.DATABASE_URL,
      RELAY_DATABASE_URL: process.env.RELAY_DATABASE_URL,
      PORT: process.env.PORT,
    };
    const owned: { client: PrismaClient; name: string }[] = [];
    const globalPc = globalThis as typeof globalThis & { prisma?: PrismaClient };
    const originalPc = globalPc.prisma;
    let privatePcName = '';
    let relayFactory: () => express.Express;
    const staffWire: any[] = [];
    let killPush = false,
      killed: Promise<void> | undefined,
      scenarioClock = 0;
    let metric: Metric = { scenario: 'setup', requests: 0, bytesIn: 0, bytesOut: 0 };
    const listen = async (app: express.Express, port = 0) => {
      const server = app.listen(port, '127.0.0.1');
      await new Promise<void>((resolve) => server.once('listening', resolve));
      return server;
    };
    const close = async (server: Server | undefined) => {
      if (!server?.listening) return;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    };
    async function database(base: string, label: string) {
      const client = new PrismaClient({ datasources: { db: { url: base } } }),
        name = `cloud_e2e_${label}_${randomBytes(6).toString('hex')}_test`;
      await client.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
      owned.push({ client, name });
      const url = new URL(base);
      url.pathname = '/' + name;
      return url.toString();
    }
    const transport: typeof fetch = (url, init) =>
      nativeFetch(
        String(url).startsWith(origin + '/') ? relayUrl + String(url).slice(origin.length) : url,
        init
      );
    async function pcRequest(
      path: string,
      body?: unknown,
      method = body === undefined ? 'GET' : 'POST'
    ) {
      const response = await nativeFetch(pcUrl + '/api/v1' + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + jwt.sign({ userId, role: 'ADMIN' }, process.env.JWT_SECRET!),
          'X-Branch-Scope': branchId,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBeLessThan(300);
      return result.data;
    }
    const cycle = async () => {
      await worker.syncWorker.cycle();
      const state = await pc.syncWorkerState.findUniqueOrThrow({ where: { id: 1 } });
      expect(state.lastError).toBeNull();
      return state;
    };
    const row = async (device: any, entity: string, id: string) =>
      (await device.db.query('SELECT data FROM records WHERE entity=? AND id=?', [entity, id]))[0];
    // A phone holds only shared records and its own user's records (vouchers, my cash).
    async function expectCopyMatchesPc(device: any, owner = userId) {
      const { sourcePage, snapshotEntities } = await import('./worker/worker-source.js');
      const cutoff = new Date(date + 'T00:00:00Z');
      cutoff.setUTCDate(cutoff.getUTCDate() - 90);
      const expected: { entity: string; id: string; branch_id: string | null; data: unknown }[] =
        [];
      for (const entity of snapshotEntities) {
        let after = '';
        for (;;) {
          const page = await sourcePage(entity, after, cutoff.toISOString(), {
            mode: 'all',
            branchIds: [branchId],
          });
          for (const record of page.records)
            if (record.op === 'upsert' && (record.userId == null || record.userId === owner))
              expected.push({
                entity: record.entity,
                id: record.id,
                branch_id: record.branchId,
                data: JSON.parse(JSON.stringify(record.data)),
              });
          if (page.done) break;
          after = page.after;
        }
      }
      // The worker sends phones only customer advance held figures (relay advertises customerAdvances).
      const phoneView = (projectCustomerAdvances({ records: expected }, true) as { records: typeof expected }).records;
      expected.splice(0, expected.length, ...phoneView);
      const compare = (a: { entity: string; id: string }, b: { entity: string; id: string }) =>
        (a.entity + ':' + a.id).localeCompare(b.entity + ':' + b.id);
      const actual = (await device.db.query('SELECT entity,id,branch_id,data FROM records')).map(
        (row: any) => ({ ...row, data: JSON.parse(row.data) })
      );
      expect(
        actual.filter((row: any) => snapshotEntities.includes(row.entity)).sort(compare)
      ).toEqual(expected.sort(compare));
      const relayed = (
        await relayDb.relayRecord.findMany({
          where: { op: 'upsert', OR: [{ userId: null }, { userId: owner }] },
        })
      ).map(
        (row: any) => ({
          entity: row.entity,
          id: row.entityId,
          branch_id: row.branchId,
          data: row.data,
        })
      );
      expect(actual.sort(compare)).toEqual(relayed.sort(compare));
    }
    async function seed(restoring = false) {
      const current = await pc.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
      expect(current[0]?.name).toBe(privatePcName);
      await pc.user.createMany({
        data: [
          {
            id: userId,
            username: 'e2e-admin',
            fullName: 'Cloud admin',
            password: 'unused',
            role: 'ADMIN',
          },
          {
            id: staffId,
            username: 'e2e-staff',
            fullName: 'Cloud staff',
            password: 'unused',
            role: 'EMPLOYEE',
          },
        ],
      });
      const branch = await pc.branch.create({
        data: {
          ...(branchId ? { id: branchId } : {}),
          code: 'E2E',
          name: 'Cloud shop',
          createdById: userId,
        },
      });
      branchId = branch.id;
      await pc.userBranchAccess.create({
        data: { userId: staffId, branchId, grantedById: userId },
      });
      const tax = await pc.taxRate.create({
        data: {
          code: 'E2E-VAT',
          name: 'VAT',
          nameAr: 'VAT',
          ratePercent: '11.000',
          effectiveFrom: new Date('2020-01-01'),
          createdById: userId,
        },
      });
      await pc.taxProfile.create({
        data: {
          code: 'E2E-DEFAULT',
          name: 'Standard VAT',
          nameAr: 'VAT',
          taxRateId: tax.id,
          isDefault: true,
        },
      });
      await pc.product.create({
        data: {
          id: productId,
          sku: 'E2E-PRODUCT',
          model: 'Test',
          name: restoring ? 'Restored fan' : 'Cloud fan',
          price: restoring ? '33.00' : '20.00',
          trackStock: true,
          stockQuantity: 20,
          createdById: userId,
        },
      });
      await pc.customer.create({
        data: {
          id: customerId,
          branchId,
          name: restoring ? 'Restored customer' : 'Cloud customer',
          phone: '123456789',
          createdBy: userId,
        },
      });
      await pc.supplier.create({
        data: {
          id: supplierId,
          branchId,
          name: 'Cloud supplier',
          phone: '123456789',
          createdById: userId,
        },
      });
      const debt = await pc.debt.create({
        data: {
          branchId,
          customerId,
          description: 'Cloud debt',
          originalAmount: '100.00',
          baseOriginalAmount: '100.00',
          dueDate: new Date(date),
          createdById: userId,
        },
      });
      debtId = debt.id;
    }
    function scenario(name: string, work: () => Promise<void>) {
      it(
        name,
        async () => {
          scenarioClock += 61000;
          metric = { scenario: name, requests: 0, bytesIn: 0, bytesOut: 0 };
          try {
            await work();
          } finally {
            metrics.push(metric);
            console.info('CLOUD_E2E_METRICS ' + JSON.stringify(metric));
          }
        },
        120000
      );
    }
    beforeAll(async () => {
      vi.stubEnv('RECEIPT_STORAGE', 'db');
      vi.stubEnv('LOG_LEVEL', 'error');
      process.env.DATABASE_URL = await database(original.DATABASE_URL!, 'pc');
      process.env.RELAY_DATABASE_URL = await database(original.RELAY_DATABASE_URL!, 'relay');
      for (const schema of ['backend/prisma/schema.prisma', 'backend/prisma/relay/schema.prisma']) {
        const result = spawnSync(
          process.execPath,
          [
            resolve(root, 'node_modules/prisma/build/index.js'),
            'migrate',
            'deploy',
            '--schema',
            schema,
          ],
          { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true }
        );
        if (result.status !== 0) throw Error('Isolated migration failed: ' + result.stderr);
      }
      vi.stubGlobal('fetch', transport);
      // Do not inherit a previous suite's global Prisma client and its shared CI database.
      vi.resetModules();
      pc = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
      privatePcName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
      globalPc.prisma = pc;
      const pcApp = await import('../../app.js');
      pc = (await import('../../lib/prisma.js')).prisma;
      const relayClient = await import(relayPath + '/client.ts'),
        relayStore = await import(relayPath + '/store.ts'),
        relay = await import(relayPath + '/app.ts');
      relayDb = relayClient.createRelayClient();
      const meter: express.RequestHandler = (req, res, next) => {
        const current = metric;
        const requestPath = req.path;
        current.requests++;
        // Observe Content-Length without consuming the stream before async device auth.
        current.bytesIn += Number(req.headers['content-length'] ?? 0);
        const end = res.end.bind(res),
          write = res.write.bind(res);
        res.write = ((chunk: any, ...args: any[]) => {
          if (chunk) current.bytesOut += Buffer.byteLength(chunk);
          return (write as any)(chunk, ...args);
        }) as typeof res.write;
        res.end = ((chunk: any, ...args: any[]) => {
          if (killPush && requestPath === '/relay/v1/worker/records') {
            killPush = false;
            res.socket?.destroy();
            killed = close(relayServer);
            return res;
          }
          if (chunk) current.bytesOut += Buffer.byteLength(chunk);
          return (end as any)(chunk, ...args);
        }) as typeof res.end;
        next();
      };
      relayFactory = () =>
        express().use(
          meter,
          relay.createRelayApp({
            store: new relayStore.RelayStore(relayDb),
            workerTokenSha256: createHash('sha256').update(secret).digest('hex'),
            log: () => {},
            now: () => Date.now() + scenarioClock,
          })
        );
      relayApp = relayFactory();
      pcServer = await listen(pcApp.app);
      pcUrl = `http://127.0.0.1:${(pcServer.address() as any).port}`;
      process.env.PORT = String((pcServer.address() as any).port);
      relayServer = await listen(relayApp);
      relayUrl = `http://127.0.0.1:${(relayServer.address() as any).port}`;
      await seed();
      worker = await import('./worker/worker-scheduler.js');
      phoneModule = await import(phonePath);
      await pcRequest(
        '/sync/worker',
        {
          enabled: true,
          relayUrl: origin,
          workerSecret: secret,
          openingStart: '00:00',
          openingEnd: '00:00',
        },
        'PUT'
      );
    }, 120000);
    afterAll(async () => {
      worker?.syncWorker.stop();
      console.info('CLOUD_E2E_METRICS_ALL ' + JSON.stringify(metrics));
      const artifact = resolve(root, 'node_modules/.cache/home-connect/cloud-e2e-metrics.json');
      await mkdir(resolve(root, 'node_modules/.cache/home-connect'), { recursive: true });
      await writeFile(artifact, JSON.stringify(metrics, null, 2) + '\n');
      for (const measurement of metrics)
        process.stdout.write('CLOUD_E2E_MEASURED ' + JSON.stringify(measurement) + '\n');
      console.info('Cloud e2e cleanup: HTTP');
      await close(pcServer);
      await close(relayServer);
      await killed;
      console.info('Cloud e2e cleanup: clients');
      await pc?.$disconnect();
      await relayDb?.$disconnect();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      if (originalPc) globalPc.prisma = originalPc;
      else delete globalPc.prisma;
      console.info('Cloud e2e cleanup: private databases');
      for (const { client, name } of owned) {
        try {
          await client.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
        } finally {
          await client.$disconnect();
        }
      }
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }, 120000);
    scenario('1 pair and full copy', async () => {
      worker.syncWorker.start();
      await vi.waitFor(
        async () =>
          expect(
            (await pc.syncWorkerState.findUnique({ where: { id: 1 } }))?.lastSuccessAt
          ).toBeInstanceOf(Date),
        { timeout: 90000, interval: 100 }
      );
      pairing = await pcRequest('/sync/worker/devices', {
        userId,
        name: 'Admin phone',
        branchIds: [branchId],
      });
      phone = await phoneModule.createCloudPhone(pairing, transport);
      await phone.sync();
      expect(await row(phone, 'product', productId)).toBeDefined();
      expect(
        JSON.parse((await row(phone, 'customer', customerId)).data).financialSummary
      ).toBeDefined();
      expect(await row(phone, 'supplier', supplierId)).toBeDefined();
      const entities = (await phone.db.query('SELECT DISTINCT entity FROM records')).map(
        (r: any) => r.entity
      );
      expect(entities).toEqual(
        expect.arrayContaining(['dashboard', 'receivables_summary', 'report'])
      );
      expect(await relayDb.relayDevice.count()).toBe(1);
      expect(await pc.product.count()).toBe(1);
      expect(phone.engine.getStatus().error).toBeNull();
    });
    scenario('2 PC price and payment delta', async () => {
      await pc.product.update({ where: { id: productId }, data: { price: '25.00' } });
      await pcRequest(`/debts/${debtId}/payments`, {
        amount: '10.00',
        paymentDate: date,
        paymentMethod: 'CASH',
        idempotencyKey: randomUUID(),
      });
      await cycle();
      await phone.sync();
      const summary = await pcRequest(
        `/customers/${customerId}/financial-summary?includeCancelled=false&includePayments=false&debtLimit=100&planLimit=100`
      );
      const local = JSON.parse((await row(phone, 'customer', customerId)).data).financialSummary;
      const phoneSummary = (projectCustomerAdvances({ records: [{ entity: 'customer', data: summary }] }, true) as {
        records: Array<{ data: unknown }> }).records[0]!.data;
      expect(local).toEqual(phoneSummary);
      expect(Buffer.from(local.summary.totalOutstanding)).toEqual(
        Buffer.from(summary.summary.totalOutstanding)
      );
      expect(JSON.parse((await row(phone, 'product', productId)).data).price).toBe('25.00');
      expect(
        (
          await relayDb.relayRecord.findUnique({
            where: { entity_entityId: { entity: 'product', entityId: productId } },
          })
        ).data.price
      ).toBe('25.00');
      expect(await pc.payment.count()).toBe(1);
    });
    scenario('3 offline actions, duplicate sends and replayed claim', async () => {
      phone.offline();
      const base = { branchId, submissionKey: randomUUID(), summary: 'Customer payment' };
      const payment = await phone.queue({
        ...base,
        type: 'customer_payment.create',
        payload: {
          targetType: 'DEBT',
          targetId: debtId,
          amount: '5.00',
          paymentDate: date,
          paymentMethod: 'CASH',
        },
      });
      const supplier = await phone.queue({
        ...base,
        submissionKey: randomUUID(),
        summary: 'Supplier payment',
        type: 'supplier_payment.create',
        payload: {
          supplierId,
          type: 'SUPPLIER_PAYMENT',
          amount: '2.00',
          currency: 'USD',
          paymentMethod: 'CASH_USD',
          transactionDate: date,
          description: 'Cloud supplier payment',
        },
      });
      const order = await phone.queue({
        ...base,
        submissionKey: randomUUID(),
        summary: 'Cloud order',
        type: 'sales_order.create',
        payload: {
          customerId,
          currency: 'USD',
          salesChannel: 'SHOP_DIRECT',
          orderDate: date,
          fulfillmentStatus: 'DELIVERED',
          paidAmount: '0.00',
          debtDueDate: date,
          items: [{ productId, quantity: 1, unitPrice: '25.00', discountAmount: '0.00' }],
        },
      });
      // A real valid 1x1 PNG; only the phone file adapter is in-memory.
      phone.photos.set(
        'capture',
        new Uint8Array(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            'base64'
          )
        )
      );
      const bill = await phone.queue({
        ...base,
        submissionKey: randomUUID(),
        summary: 'Bill photo',
        type: 'supplier_bill.upload',
        payload: { supplierId },
        photo: { uri: 'capture', mime: 'image/png' },
      });
      await phone.sync();
      expect(
        (await phone.rows()).map((r: any) => r.local_status),
        JSON.stringify((await phone.rows()).map((r: any) => ({ type: r.type, result: r.result })))
      ).toEqual(['queued', 'queued', 'queued', 'queued']);
      expect(await relayDb.relayOutbox.count()).toBe(0);
      phone.reconnect();
      await phone.sync();
      for (const action of [payment, supplier, order, bill]) {
        const response = await transport(origin + '/relay/v1/device/actions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${pairing.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: action.id,
            type: action.type,
            branchId,
            payload: JSON.parse(action.payload),
            createdAt: action.created_at,
            ...(action.photo_path
              ? { photo: { mime: action.photo_mime, size: action.photo_size } }
              : {}),
          }),
        });
        expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
      }
      const { WorkerRelay } = await import('./worker/relay-client.js'),
        relay = new WorkerRelay(origin, secret, Date.now() + 60000);
      const claims = await relay.request('/outbox/claim', { limit: 20 });
      expect(claims).toHaveLength(4);
      const { applyAction } = await import('./worker/worker-actions.js');
      for (const action of claims) {
        await applyAction(action, relay, Date.now() + 60000);
        await applyAction(action, relay, Date.now() + 60000);
        const outcome = await pc.syncAppliedAction.findUniqueOrThrow({
          where: { actionId: action.id },
        });
        expect(outcome.status, JSON.stringify({ type: action.type, result: outcome.result })).toBe(
          'applied'
        );
      }
      await cycle();
      await phone.sync();
      expect(
        (await phone.rows()).map((r: any) => r.local_status),
        JSON.stringify((await phone.rows()).map((r: any) => ({ type: r.type, result: r.result })))
      ).toEqual(['applied', 'applied', 'applied', 'applied']);
      expect(
        JSON.parse((await phone.rows()).find((r: any) => r.id === payment.id).result).receipt
      ).toHaveProperty('payment');
      expect(await pc.payment.count({ where: { idempotencyKey: payment.id } })).toBe(1);
      expect(await pc.supplierTransaction.count({ where: { idempotencyKey: supplier.id } })).toBe(
        1
      );
      expect(await pc.salesOrder.count({ where: { idempotencyKey: order.id } })).toBe(1);
      expect(await pc.supplierReceivingReceipt.count({ where: { id: bill.id } })).toBe(1);
      expect(
        Buffer.from(
          (await pc.supplierReceiptBlob.findUniqueOrThrow({ where: { receiptId: bill.id } })).data
        )
      ).toEqual(Buffer.from(phone.photos.get('capture')));
      expect(await relayDb.relayOutbox.count({ where: { status: 'applied' } })).toBe(4);
      expect(await pc.syncAppliedAction.count()).toBe(4);
    });
    scenario('4 refusal preserves the exact PC message', async () => {
      const staffPair = await pcRequest('/sync/worker/devices', {
        userId: staffId,
        name: 'Staff phone',
        branchIds: [branchId],
      });
      staffPhone = await phoneModule.createCloudPhone(staffPair, async (url: any, init: any) => {
        const response = await transport(url, init);
        if (new URL(String(url)).pathname.endsWith('/records'))
          staffWire.push(...(await response.clone().json()).records);
        return response;
      });
      await staffPhone.sync();
      const report = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Admin report',
        type: 'report.request',
        payload: { reportId: 'sales-summary', filters: { period: 'today' } },
      });
      await staffPhone.sync();
      await cycle();
      await staffPhone.sync();
      const journal = await pc.syncAppliedAction.findUniqueOrThrow({
        where: { actionId: report.id },
      });
      expect(journal.status).toBe('refused');
      const local = (await staffPhone.rows())[0];
      expect(JSON.parse(local.result)).toEqual(journal.result);
      expect((journal.result as any).message).toBeTruthy();
      const { readReport } = await import('./worker/report-read.js');
      let deniedError: unknown;
      await readReport('sales-summary', { period: 'today' }, async (path) => {
        const denied = await nativeFetch(pcUrl + '/api/v1' + path, {
          headers: {
            Authorization:
              'Bearer ' + jwt.sign({ userId: staffId, role: 'EMPLOYEE' }, process.env.JWT_SECRET!),
            'X-Branch-Scope': branchId,
          },
        });
        expect(denied.status).toBe(403);
        deniedError = (await denied.json()).error;
        return {};
      });
      expect(journal.result).toEqual(deniedError);
      expect((await relayDb.relayOutbox.findUnique({ where: { id: report.id } })).result).toEqual(
        journal.result
      );
    });
    scenario('4b funds box: handover, admin confirm, expense with receipt photo', async () => {
      const { TreasuryService } = await import('../treasury/treasury.service.js'),
        { runFinancialTransaction } = await import('../financial/infrastructure/transaction.js');
      const fund = (user: string, amount: string) =>
        runFinancialTransaction((tx: any) =>
          TreasuryService.receive(tx, {
            branchId,
            userId: user,
            businessDate: date,
            amount,
            currency: 'USD',
            exchangeRate: '1',
            method: 'CASH',
            sourceType: 'E2E_FUNDING',
            sourceId: randomUUID(),
          })
        );
      const staffCustody = (await fund(staffId, '100')).toBoxId!,
        adminCustody = (await fund(userId, '50')).toBoxId!;
      const shopCash = await pc.cashBox.create({
        data: { branchId, name: 'Shop cash USD', kind: 'BRANCH_CASH', currency: 'USD' },
      });
      const category = await pc.expenseCategory.create({
        data: { nameEn: 'E2E fuel', nameAr: 'E2E fuel', kind: 'EXPENSE' },
      });
      // Figures refresh at most every 15 minutes; start a fresh run so this scenario sees them now.
      await pc.syncWorkerState.update({ where: { id: 1 }, data: { figureSnapshots: {} } });
      await cycle();
      await staffPhone.sync();
      await phone.sync();
      expect(await row(staffPhone, 'treasury_box', shopCash.id)).toBeDefined();
      expect(await row(staffPhone, 'expense_category', category.id)).toBeDefined();
      const staffCash = await staffPhone.db.query(
        "SELECT data FROM records WHERE entity='my_cash'"
      );
      expect(staffCash).toHaveLength(1);
      const staffBoxes = JSON.parse(staffCash[0].data).response.boxes;
      expect(staffBoxes.map((box: any) => [box.id, box.balance])).toEqual([
        [staffCustody, expect.stringMatching(/^100(\.0+)?$/)],
      ]);
      expect(JSON.parse(staffCash[0].data).response.canRecordExpense).toBe(false);
      expect(
        await staffPhone.db.query("SELECT id FROM records WHERE entity='treasury_summary'")
      ).toEqual([]);
      expect(
        await phone.db.query("SELECT id FROM records WHERE entity='treasury_summary'")
      ).toHaveLength(1);

      // Staff hands 60 USD over to the shop cash box; it waits for an admin.
      const handover = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Hand over',
        type: 'treasury_handover.create',
        payload: { fromBoxId: staffCustody, toBoxId: shopCash.id, amount: '60.00', reason: 'End of day' },
      });
      await staffPhone.sync();
      // One tick applies the action; the next pushes the voucher it created.
      await cycle();
      await cycle();
      await staffPhone.sync();
      await phone.sync();
      const sent = (await staffPhone.rows()).find((r: any) => r.id === handover.id);
      expect(sent.local_status, sent.result).toBe('applied');
      const voucher = await pc.treasuryVoucher.findFirstOrThrow({
        where: { sourceType: 'BOX_TRANSFER', sourceId: handover.id },
      });
      expect([voucher.status, voucher.createdById, voucher.amount.toFixed(2)]).toEqual([
        'PENDING',
        staffId,
        '60.00',
      ]);
      expect(JSON.parse((await row(staffPhone, 'treasury_voucher', voucher.id)).data).status).toBe(
        'PENDING'
      );
      // The admin sees it waiting, but never receives the staff member's voucher itself.
      expect(await row(phone, 'treasury_voucher', voucher.id)).toBeUndefined();
      expect(
        (
          await relayDb.relayRecord.findUniqueOrThrow({
            where: { entity_entityId: { entity: 'treasury_voucher', entityId: voucher.id } },
          })
        ).userId
      ).toBe(staffId);

      const confirm = await phone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Confirm handover',
        type: 'treasury_handover.confirm',
        payload: { voucherId: voucher.id },
      });
      await phone.sync();
      await cycle();
      await cycle();
      await phone.sync();
      await staffPhone.sync();
      const decided = (await phone.rows()).find((r: any) => r.id === confirm.id);
      expect(decided.local_status, decided.result).toBe('applied');
      expect((await pc.treasuryVoucher.findUniqueOrThrow({ where: { id: voucher.id } })).status).toBe(
        'POSTED'
      );
      expect(JSON.parse((await row(staffPhone, 'treasury_voucher', voucher.id)).data).status).toBe(
        'POSTED'
      );
      expect(
        (await pc.cashBox.findUniqueOrThrow({ where: { id: shopCash.id } })).balance.toFixed(2)
      ).toBe('60.00');

      // The admin records an expense from their own custody, with a receipt photo as a follow-up.
      const custodyBefore = (await pc.cashBox.findUniqueOrThrow({ where: { id: adminCustody } }))
        .balance;
      phone.photos.set(
        'receipt',
        new Uint8Array(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            'base64'
          )
        )
      );
      const expense = await phone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Expense',
        type: 'expense.create',
        payload: {
          categoryId: category.id,
          boxId: adminCustody,
          amount: '12.50',
          currency: 'USD',
          note: 'Generator fuel',
        },
      });
      const photo = await phone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Expense receipt',
        type: 'expense.photo',
        payload: { expenseActionId: expense.id },
        photo: { uri: 'receipt', mime: 'image/png' },
      });
      await phone.sync();
      await cycle();
      await cycle();
      await phone.sync();
      const rows = await phone.rows();
      for (const action of [expense, photo]) {
        const done = rows.find((r: any) => r.id === action.id);
        const applied = await pc.syncAppliedAction.findUnique({ where: { actionId: action.id } });
        expect(done.local_status, JSON.stringify({ type: done.type, result: done.result, applied, relay: await relayDb.relayOutbox.findUnique({ where: { id: action.id }, select: { status: true, attempts: true, claimedAt: true } }) })).toBe('applied');
      }
      const recorded = await pc.expense.findUniqueOrThrow({ where: { requestId: expense.id } });
      expect(recorded.amount.toFixed(2)).toBe('12.50');
      expect(JSON.parse(rows.find((r: any) => r.id === expense.id).result).id).toBe(recorded.id);
      expect(
        (await pc.cashBox.findUniqueOrThrow({ where: { id: adminCustody } })).balance.toFixed(2)
      ).toBe(custodyBefore.minus('12.50').toFixed(2));
      expect(
        Buffer.from(
          (await pc.expensePhoto.findUniqueOrThrow({ where: { expenseId: recorded.id } })).data!
        )
      ).toEqual(Buffer.from(phone.photos.get('receipt')));

      // Nothing of the admin's own reached the staff phone.
      const adminVouchers = (
        await pc.treasuryVoucher.findMany({ where: { createdById: userId }, select: { id: true } })
      ).map((v: { id: string }) => v.id);
      expect(adminVouchers.length).toBeGreaterThan(0);
      expect(
        staffWire.filter(
          (record) =>
            (record.entity === 'treasury_voucher' && adminVouchers.includes(record.id)) ||
            (record.entity === 'treasury_summary' && record.op === 'upsert')
        )
      ).toEqual([]);
      expect(
        await staffPhone.db.query(
          `SELECT id FROM records WHERE entity='treasury_voucher' AND id IN (${adminVouchers
            .map(() => '?')
            .join(',')})`,
          adminVouchers
        )
      ).toEqual([]);
      // Each phone's funds box copy equals the PC's, limited to its own user's vouchers.
      const { sourcePage } = await import('./worker/worker-source.js');
      for (const [device, owner, admin] of [
        [phone, userId, true],
        [staffPhone, staffId, false],
      ] as const)
        for (const entity of ['treasury_box', 'expense_category', 'treasury_voucher']) {
          const page = await sourcePage(entity, '', '', { mode: 'all', branchIds: [branchId] });
          const expected = page.records
            .filter(
              (record: any) =>
                record.op === 'upsert' &&
                (record.userId == null || record.userId === owner) &&
                (admin || record.minRole !== 'ADMIN')
            )
            .map((record: any) => ({ id: record.id, data: JSON.parse(JSON.stringify(record.data)) }))
            .sort((a: any, b: any) => a.id.localeCompare(b.id));
          const actual = (await device.db.query('SELECT id,data FROM records WHERE entity=?', [entity]))
            .map((r: any) => ({ id: r.id, data: JSON.parse(r.data) }))
            .sort((a: any, b: any) => a.id.localeCompare(b.id));
          expect(actual, entity).toEqual(expected);
          if (entity === 'treasury_voucher') expect(actual.length).toBeGreaterThan(0);
        }
    });
    scenario('4c cheques: staff take one with two photos, the admin sees it due and deposits it', async () => {
      const bank = await pc.cashBox.create({
        data: { branchId, name: 'E2E bank USD', kind: 'BANK', currency: 'USD' },
      });
      const due = new Date(date + 'T00:00:00Z');
      due.setUTCDate(due.getUTCDate() + 3);
      const dueDate = due.toISOString().slice(0, 10);
      const png = (fill: string) =>
        new Uint8Array(Buffer.concat([
          Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
          Buffer.from(fill),
        ]));
      staffPhone.photos.set('front', png('front'));
      staffPhone.photos.set('back', png('back'));
      // Staff take a 75 USD cheque as the customer's credit, front and back photos as follow-ups.
      const taken = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Cheque',
        type: 'cheque.receive',
        payload: {
          target: 'ADVANCE',
          customerId,
          amount: '75.00',
          currency: 'USD',
          cheque: { number: 'E2E-001', bankName: 'Cloud bank', partyName: 'Cloud customer', issueDate: date, dueDate },
        },
      });
      const photos = [];
      for (const side of ['front', 'back'])
        photos.push(
          await staffPhone.queue({
            branchId,
            submissionKey: randomUUID(),
            summary: `Cheque ${side}`,
            type: 'cheque.photo',
            payload: { chequeActionId: taken.id, side },
            photo: { uri: side, mime: 'image/png' },
          })
        );
      await staffPhone.sync();
      await cycle();
      await cycle();
      // Figures refresh every 15 minutes; start a fresh run so the owner figures include the new cheque.
      await pc.syncWorkerState.update({ where: { id: 1 }, data: { figureSnapshots: {} } });
      await cycle();
      await staffPhone.sync();
      await phone.sync();
      const staffRows = await staffPhone.rows();
      for (const action of [taken, ...photos]) {
        const done = staffRows.find((r: any) => r.id === action.id);
        expect(done.local_status, JSON.stringify({ type: done.type, result: done.result })).toBe('applied');
      }
      const cheque = await pc.cheque.findFirstOrThrow({
        where: { branchId, number: 'E2E-001' },
        include: { photos: true },
      });
      expect([cheque.status, cheque.amount.toFixed(2), cheque.createdById]).toEqual(['ON_HAND', '75.00', staffId]);
      expect(JSON.parse(staffRows.find((r: any) => r.id === taken.id).result)).toMatchObject({ chequeId: cheque.id });
      expect(
        cheque.photos
          .map((photo: any) => [photo.side, Buffer.from(photo.data!).equals(Buffer.from(staffPhone.photos.get(photo.side.toLowerCase())))])
          .sort()
      ).toEqual([['BACK', true], ['FRONT', true]]);

      // The admin's phone holds the cheque and sees it due this week; staff phones never get it.
      const held = JSON.parse((await row(phone, 'cheque', cheque.id)).data);
      expect(held).toMatchObject({ id: cheque.id, status: 'ON_HAND', dueDate, amount: '75.00', photos: { front: true, back: true } });
      expect(await row(staffPhone, 'cheque', cheque.id)).toBeUndefined();
      const summary = JSON.parse(
        (await phone.db.query("SELECT data FROM records WHERE entity='treasury_summary'"))[0].data
      ).response;
      expect(summary.chequesDueWeek.map((c: any) => c.id)).toContain(cheque.id);
      expect(await phone.db.query("SELECT id FROM records WHERE entity='owner_today'")).toHaveLength(1);
      expect(
        await staffPhone.db.query(
          "SELECT id FROM records WHERE entity IN ('cheque','treasury_summary','owner_today')"
        )
      ).toEqual([]);
      expect(
        staffWire.filter((record) => ['cheque', 'owner_today'].includes(record.entity) && record.op === 'upsert')
      ).toEqual([]);

      // The admin deposits it into the bank box.
      const deposit = await phone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Deposit cheque',
        type: 'cheque.deposit',
        payload: { chequeId: cheque.id, bankBoxId: bank.id },
      });
      await phone.sync();
      await cycle();
      await cycle();
      await phone.sync();
      const deposited = (await phone.rows()).find((r: any) => r.id === deposit.id);
      expect(deposited.local_status, deposited.result).toBe('applied');
      const after = await pc.cheque.findUniqueOrThrow({ where: { id: cheque.id } });
      expect([after.status, after.bankBoxId]).toEqual(['DEPOSITED', bank.id]);
      expect(JSON.parse((await row(phone, 'cheque', cheque.id)).data)).toMatchObject({ status: 'DEPOSITED', bankBoxId: bank.id });

      // A cheque against the debt: the debt route answers with the debt, so the worker
      // finds the cheque through the payment it recorded, and the photo still lands.
      staffPhone.photos.set('debt-front', png('debt-front'));
      const onDebt = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Cheque on debt',
        type: 'cheque.receive',
        payload: {
          target: 'DEBT',
          targetId: debtId,
          customerId,
          amount: '1.00',
          currency: 'USD',
          cheque: { number: 'E2E-002', bankName: 'Cloud bank', partyName: 'Cloud customer', issueDate: date, dueDate },
        },
      });
      const debtPhoto = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Cheque front',
        type: 'cheque.photo',
        payload: { chequeActionId: onDebt.id, side: 'front' },
        photo: { uri: 'debt-front', mime: 'image/png' },
      });
      await staffPhone.sync();
      await cycle();
      await cycle();
      await staffPhone.sync();
      const debtRows = await staffPhone.rows();
      for (const action of [onDebt, debtPhoto]) {
        const done = debtRows.find((r: any) => r.id === action.id);
        expect(done.local_status, JSON.stringify({ type: done.type, result: done.result })).toBe('applied');
      }
      const debtCheque = await pc.cheque.findFirstOrThrow({ where: { branchId, number: 'E2E-002' }, include: { photos: true } });
      expect(JSON.parse(debtRows.find((r: any) => r.id === onDebt.id).result)).toMatchObject({ chequeId: debtCheque.id, paymentId: debtCheque.paymentId });
      expect(debtCheque.photos.map((p: any) => p.side)).toEqual(['FRONT']);

      // Renaming the customer re-sends their open cheques with the new name.
      const name = (await pc.customer.findUniqueOrThrow({ where: { id: customerId } })).name;
      await pc.customer.update({ where: { id: customerId }, data: { name: 'Renamed cheque customer' } });
      await cycle();
      await phone.sync();
      for (const id of [cheque.id, debtCheque.id])
        expect(JSON.parse((await row(phone, 'cheque', id)).data).customer).toEqual({ id: customerId, name: 'Renamed cheque customer' });
      await pc.customer.update({ where: { id: customerId }, data: { name } });
      await cycle();
      await phone.sync();
    });
    scenario('4d repairs: the same staff take a job in with two photos, move it, hand it back with the cash; the admin sees it closed', async () => {
      const png = (fill: string) =>
        new Uint8Array(Buffer.concat([
          Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
          Buffer.from(fill),
        ]));
      const settle = async (device: any, actions: any[]) => {
        await device.sync();
        await cycle();
        await cycle();
        await device.sync();
        const rows = await device.rows();
        return actions.map((action) => rows.find((r: any) => r.id === action.id));
      };
      const expectApplied = (rows: any[]) => {
        for (const done of rows) expect(done.local_status, JSON.stringify({ type: done.type, result: done.result })).toBe('applied');
      };
      // Staff take the fan in for repair, serial and charger noted, with two intake photos as follow-ups.
      staffPhone.photos.set('intake-1', png('intake-1'));
      staffPhone.photos.set('intake-2', png('intake-2'));
      const create = await staffPhone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'New repair',
        type: 'service_job.create',
        payload: { customerId, productId, serialNumber: 'E2E-SN-1', issueDescription: 'Fan does not spin',
          accessoriesReceived: 'Remote', requestType: 'WORKSHOP_DROP_OFF' },
      });
      const photos = [];
      for (const uri of ['intake-1', 'intake-2'])
        photos.push(await staffPhone.queue({
          branchId,
          submissionKey: randomUUID(),
          summary: 'Repair photo',
          type: 'service_job.photo',
          payload: { jobActionId: create.id, stage: 'intake' },
          photo: { uri, mime: 'image/png' },
        }));
      expectApplied(await settle(staffPhone, [create, ...photos]));
      const job = await pc.serviceJob.findFirstOrThrow({ where: { idempotencyKey: create.id }, include: { photos: true } });
      expect([job.status, job.serialNumber, job.accessoriesReceived, job.createdById, job.serviceCreatedDate.toISOString().slice(0, 10)])
        .toEqual(['RECEIVED', 'E2E-SN-1', 'Remote', staffId, date]);
      expect(job.photos.map((photo: any) => photo.stage)).toEqual(['INTAKE', 'INTAKE']);
      expect(job.photos.map((photo: any) => Buffer.from(photo.data!).toString('latin1').slice(-8)).sort()).toEqual(['intake-1', 'intake-2']);
      await cycle();
      await staffPhone.sync();
      await phone.sync();
      // Every role in the branch holds the job, with photo counts and no hidden cost.
      for (const device of [staffPhone, phone])
        expect(JSON.parse((await row(device, 'service_job', job.id)).data)).toMatchObject({
          id: job.id, status: 'RECEIVED', serialNumber: 'E2E-SN-1', photos: { intake: 2, delivery: 0 }, customer: { id: customerId },
        });

      // Staff move it to ready for pickup.
      const ready = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'Ready', type: 'service_job.status',
        payload: { serviceJobId: job.id, fromStatus: 'RECEIVED', status: 'READY_FOR_PICKUP' },
      });
      expectApplied(await settle(staffPhone, [ready]));
      expect((await pc.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('READY_FOR_PICKUP');

      // The same staff take 10 USD cash from the customer: it lands in their own custody box.
      const custody = await pc.cashBox.findFirst({ where: { branchId, ownerUserId: staffId, kind: 'CUSTODY', currency: 'USD' } });
      const before = custody?.balance.toFixed(2) ?? '0.00';
      const pay = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'Repair payment', type: 'customer_payment.create',
        payload: { targetType: 'DEBT', targetId: debtId, amount: '10.00', paymentDate: date, paymentMethod: 'CASH' },
      });
      expectApplied(await settle(staffPhone, [pay]));
      const after = await pc.cashBox.findFirstOrThrow({ where: { branchId, ownerUserId: staffId, kind: 'CUSTODY', currency: 'USD' } });
      expect(after.balance.toFixed(2)).toBe((Number(before) + 10).toFixed(2));

      // Renaming the customer re-sends the open job with the new name.
      const name = (await pc.customer.findUniqueOrThrow({ where: { id: customerId } })).name;
      await pc.customer.update({ where: { id: customerId }, data: { name: 'Renamed repair customer' } });
      await cycle();
      await phone.sync();
      expect(JSON.parse((await row(phone, 'service_job', job.id)).data).customer.name).toBe('Renamed repair customer');
      await pc.customer.update({ where: { id: customerId }, data: { name } });

      // The same staff hand it back with a handed-back photo; the job closes, dated today.
      staffPhone.photos.set('delivery-1', png('delivery-1'));
      const handBack = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'Hand back', type: 'service_job.status',
        payload: { serviceJobId: job.id, fromStatus: 'READY_FOR_PICKUP', status: 'DELIVERED_TO_CUSTOMER' },
      });
      const deliveryPhoto = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'Repair photo', type: 'service_job.photo',
        payload: { serviceJobId: job.id, stage: 'delivery' }, photo: { uri: 'delivery-1', mime: 'image/png' },
      });
      expectApplied(await settle(staffPhone, [handBack, deliveryPhoto]));
      const audit = await pc.serviceAudit.findFirstOrThrow({ where: { serviceJobId: job.id, action: 'CHANGE_STATUS' }, orderBy: { changedAt: 'desc' } });
      expect([audit.changedById, audit.afterValues]).toEqual([staffId, { status: 'DELIVERED_TO_CUSTOMER' }]);
      const closed = await pc.serviceJob.findUniqueOrThrow({ where: { id: job.id } });
      expect([closed.status, closed.returnedToCustomerDate?.toISOString().slice(0, 10)]).toEqual(['DELIVERED_TO_CUSTOMER', date]);
      await cycle();
      await phone.sync();
      await staffPhone.sync();
      // The admin only sees it closed, with both stages of photos.
      for (const device of [phone, staffPhone])
        expect(JSON.parse((await row(device, 'service_job', job.id)).data)).toMatchObject({
          status: 'DELIVERED_TO_CUSTOMER', closedAt: expect.any(String), photos: { intake: 2, delivery: 1 },
          lastChange: { status: 'DELIVERED_TO_CUSTOMER', byName: 'Cloud staff' },
        });
    });
    scenario('4e stock across branches: staff send 3 to another branch, its staff receive them; the admin adds a scanned product and prices it', async () => {
      const settle = async (device: any, actions: any[]) => {
        await device.sync();
        await cycle();
        await cycle();
        await device.sync();
        const rows = await device.rows();
        for (const action of actions) {
          const done = rows.find((r: any) => r.id === action.id);
          expect(done.local_status, JSON.stringify({ type: done.type, result: done.result })).toBe('applied');
        }
      };
      const data = async (device: any, entity: string, id: string) => JSON.parse((await row(device, entity, id)).data);
      // A second branch with its own staff member, and a product with 10 units in the first one.
      const other = await pc.branch.create({ data: { code: 'E2E2', name: 'Second shop', createdById: userId } });
      const otherStaffId = randomUUID();
      await pc.user.create({ data: { id: otherStaffId, username: 'e2e-staff-2', fullName: 'Second staff', password: 'unused', role: 'EMPLOYEE' } });
      await pc.userBranchAccess.create({ data: { userId: otherStaffId, branchId: other.id, grantedById: userId } });
      const heater = await pc.product.create({ data: { sku: 'E2E-HEATER', model: 'H-1', name: 'Cloud heater', barcode: 'E2EHEATER1',
        price: '40.00', trackStock: true, stockQuantity: 10, createdById: userId } });
      await pc.productBranchStock.create({ data: { productId: heater.id, branchId, quantity: 10, openedAt: new Date(), openedById: userId } });
      await cycle();
      const otherPair = await pcRequest('/sync/worker/devices', { userId: otherStaffId, name: 'Second staff phone', branchIds: [other.id] });
      const otherPhone = await phoneModule.createCloudPhone(otherPair, transport);
      await otherPhone.sync();
      await staffPhone.sync();
      expect((await data(staffPhone, 'transfer_branch', other.id)).name).toBe('Second shop');

      // Staff in the first branch create and send a transfer of 3 units.
      const create = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'New transfer', type: 'stock_transfer.create',
        payload: { fromBranchId: branchId, toBranchId: other.id, items: [{ productId: heater.id, quantity: 3 }] },
      });
      const send = await staffPhone.queue({
        branchId, submissionKey: randomUUID(), summary: 'Send transfer', type: 'stock_transfer.send', payload: { transferActionId: create.id },
      });
      await settle(staffPhone, [create, send]);
      const transfer = await pc.stockTransfer.findFirstOrThrow({ where: { toBranchId: other.id }, include: { items: true } });
      expect(transfer.status).toBe('SENT');
      await cycle();
      await staffPhone.sync();
      await otherPhone.sync();
      // Each branch holds its own side only, and no cost reaches staff.
      expect(await data(staffPhone, 'stock_transfer_out', transfer.id)).toMatchObject({ status: 'SENT', number: transfer.number });
      expect(await row(staffPhone, 'stock_transfer_in', transfer.id)).toBeUndefined();
      expect(await data(otherPhone, 'stock_transfer_in', transfer.id)).toMatchObject({
        status: 'SENT', fromBranch: { name: 'Cloud shop' }, lines: [{ productId: heater.id, quantity: 3, barcode: 'E2EHEATER1' }] });
      expect(await row(otherPhone, 'stock_transfer_out', transfer.id)).toBeUndefined();
      for (const device of [staffPhone, otherPhone])
        expect(JSON.stringify(await device.db.query("SELECT data FROM records WHERE entity LIKE 'stock_transfer%'"))).not.toMatch(/cost/i);

      // Staff in the second branch receive all 3.
      const receive = await otherPhone.queue({
        branchId: other.id, submissionKey: randomUUID(), summary: 'Receive transfer', type: 'stock_transfer.receive',
        payload: { transferId: transfer.id, items: [{ lineId: transfer.items[0]!.id, receivedQuantity: 3, shortQuantity: 0 }] },
      });
      await settle(otherPhone, [receive]);
      expect((await pc.stockTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status).toBe('RECEIVED');
      await cycle();
      await staffPhone.sync();
      await otherPhone.sync();
      for (const [device, branch, quantity] of [[staffPhone, branchId, 7], [otherPhone, other.id, 3]] as const) {
        expect((await data(device, 'product', heater.id)).branchQuantities).toEqual([expect.objectContaining({ branchId: branch, quantity })]);
        expect((await data(device, device === staffPhone ? 'stock_transfer_out' : 'stock_transfer_in', transfer.id)).status).toBe('RECEIVED');
      }

      // An employee may not add products; the PC refuses the phone's action.
      const refused = await staffPhone.queue({ branchId, submissionKey: randomUUID(), summary: 'New product', type: 'product.create',
        payload: { name: 'Employee iron', model: 'I-1' } });
      await staffPhone.sync();
      await cycle();
      await cycle();
      await staffPhone.sync();
      const denial = (await staffPhone.rows()).find((r: any) => r.id === refused.id);
      expect(denial.local_status, JSON.stringify(denial.result)).toBe('refused');
      expect(await pc.product.findFirst({ where: { name: 'Employee iron' } })).toBeNull();

      // An accountant pairs as an employee but may add: the PC applies their own role.
      const { receivedById } = await pc.stockTransfer.findUniqueOrThrow({ where: { id: transfer.id } });
      await pc.user.update({ where: { id: receivedById! }, data: { role: 'ACCOUNTANT' } });
      // As the PC's user screen does: a role change drops the cached one.
      (await import('../../lib/user-session-status.js')).invalidateUserSessionStatus(receivedById!);
      const byAccountant = await otherPhone.queue({ branchId: other.id, submissionKey: randomUUID(), summary: 'New product', type: 'product.create',
        payload: { name: 'Accountant iron', model: 'I-2' } });
      await settle(otherPhone, [byAccountant]);
      expect((await pc.product.findFirstOrThrow({ where: { name: 'Accountant iron' } })).createdById).toBe(receivedById);

      // The admin scans a barcode the shop does not know, adds the product with a photo, then sets its prices.
      const barcode = 'E2EKETTLE1';
      expect(await pc.product.findFirst({ where: { barcode } })).toBeNull();
      phone.photos.set('kettle', new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')));
      const added = await phone.queue({ branchId, submissionKey: randomUUID(), summary: 'New product', type: 'product.create',
        payload: { name: 'Scanned kettle', model: 'K-1', barcode } });
      const picture = await phone.queue({ branchId, submissionKey: randomUUID(), summary: 'Product photo', type: 'product.image',
        payload: { productActionId: added.id }, photo: { uri: 'kettle', mime: 'image/png' } });
      await settle(phone, [added, picture]);
      const kettle = await pc.product.findFirstOrThrow({ where: { barcode }, include: { image: true } });
      expect([kettle.idempotencyKey, kettle.createdById, kettle.image?.mimeType]).toEqual([added.id, userId, 'image/png']);
      const priced = await phone.queue({ branchId, submissionKey: randomUUID(), summary: 'Edit product', type: 'product.update',
        payload: { productId: kettle.id, price: '30.00' } });
      const costed = await phone.queue({ branchId, submissionKey: randomUUID(), summary: 'Cost price', type: 'product.pricing',
        payload: { productId: kettle.id, costPrice: '18.00', reason: 'Set from the phone' } });
      await settle(phone, [priced, costed]);
      const saved = await pc.product.findUniqueOrThrow({ where: { id: kettle.id } });
      expect([saved.price?.toFixed(2), saved.costPrice?.toFixed(2)]).toEqual(['30.00', '18.00']);
      await cycle();
      await phone.sync();
      await staffPhone.sync();
      expect(await data(phone, 'product', kettle.id)).toMatchObject({ price: '30.00', barcode });
      const staffCopy = await data(staffPhone, 'product', kettle.id);
      expect(staffCopy).toMatchObject({ price: '30.00', barcode });
      expect(staffCopy).not.toHaveProperty('costPrice');
      expect(staffCopy).not.toHaveProperty('averageCostUsd');
      expect(JSON.stringify(staffCopy)).not.toContain('18.00');
      expect(staffPhone.engine.getStatus().error).toBeNull();
      expect(otherPhone.engine.getStatus().error).toBeNull();
    });
    scenario('5 staff visibility and role downgrade deletes', async () => {
      expect(
        staffWire.filter(
          (record) =>
            record.op === 'upsert' &&
            (record.minRole === 'ADMIN' || ['report', 'user'].includes(record.entity))
        )
      ).toEqual([]);
      expect(
        await staffPhone.db.query(
          "SELECT id FROM records WHERE min_role='ADMIN' OR entity IN ('user','report')"
        )
      ).toEqual([]);
      expect(
        (await phone.db.query("SELECT id FROM records WHERE entity='report'")).length
      ).toBeGreaterThan(0);
      await relayDb.relayDevice.update({
        where: { id: pairing.deviceId },
        data: { role: 'EMPLOYEE' },
      });
      await phone.sync();
      expect(
        await phone.db.query(
          "SELECT id FROM records WHERE min_role='ADMIN' OR entity IN ('user','report')"
        )
      ).toEqual([]);
      expect(await pc.user.findUnique({ where: { id: userId } })).toMatchObject({ role: 'ADMIN' });
      expect((await relayDb.relayDevice.findUnique({ where: { id: pairing.deviceId } })).role).toBe(
        'EMPLOYEE'
      );
    });
    scenario('6 PC revoke wipes data and retains unsent summaries', async () => {
      await phone.queue({
        branchId,
        submissionKey: randomUUID(),
        summary: 'Unsent payment retained',
        type: 'customer_payment.create',
        payload: {
          targetType: 'DEBT',
          targetId: debtId,
          amount: '1.00',
          paymentDate: date,
          paymentMethod: 'CASH',
        },
      });
      const before = await pc.payment.count();
      await pcRequest(`/sync/worker/devices/${pairing.deviceId}/revoke`, {});
      // The engine's /me rejection must happen before any sender can deliver the queued work.
      await phone.sync();
      expect(phone.revoked).toBe(true);
      expect(await phone.db.query('SELECT * FROM records')).toEqual([]);
      expect(await phone.db.query('SELECT * FROM staging_records')).toEqual([]);
      expect(await phone.db.query('SELECT * FROM sync_state')).toEqual([]);
      expect(
        (await phone.rows()).find((r: any) => r.summary === 'Unsent payment retained')
      ).toMatchObject({ archived: 1, payload: '{}', photo_path: null });
      expect(await pc.payment.count()).toBe(before);
      expect(
        (await relayDb.relayDevice.findUnique({ where: { id: pairing.deviceId } })).revokedAt
      ).not.toBeNull();
    });
    scenario('7 backup restore replaces relay snapshot without ghosts', async () => {
      const restorePair = await pcRequest('/sync/worker/devices', {
        userId,
        name: 'Restore phone',
        branchIds: [branchId],
      });
      restorePhone = await phoneModule.createCloudPhone(restorePair, transport);
      await restorePhone.sync();
      const ghost = randomUUID();
      await pc.product.create({
        data: {
          id: ghost,
          sku: 'GHOST',
          model: 'Old',
          name: 'Not in backup',
          price: '9.00',
          createdById: userId,
        },
      });
      await cycle();
      await restorePhone.sync();
      expect(await row(restorePhone, 'product', ghost)).toBeDefined();
      // Only this suite's private database is truncated; CI's shared fixture databases are never reset.
      const oldRelayCursor = (await relayDb.relayWorker.findUniqueOrThrow({ where: { id: 1 } }))
        .lastPcSeq;
      const current = await pc.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
      expect(current[0]?.name).toBe(privatePcName);
      const tables = await pc.$queryRaw<
        { tablename: string }[]
      >`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
      await pc.$executeRawUnsafe(
        'TRUNCATE ' +
          tables.map(({ tablename }) => '"' + tablename.replaceAll('"', '""') + '"').join(',') +
          ' RESTART IDENTITY CASCADE'
      );
      await seed(true);
      await pcRequest(
        '/sync/worker',
        {
          enabled: true,
          relayUrl: origin,
          workerSecret: secret,
          openingStart: '00:00',
          openingEnd: '00:00',
        },
        'PUT'
      );
      const restoredState = await cycle();
      expect(BigInt(restoredState.lastPushedSeq)).toBeLessThan(BigInt(oldRelayCursor));
      await restorePhone.sync();
      expect(await row(restorePhone, 'product', ghost)).toBeUndefined();
      expect(JSON.parse((await row(restorePhone, 'product', productId)).data).name).toBe(
        'Restored fan'
      );
      const { sourcePage } = await import('./worker/worker-source.js');
      const expected = await sourcePage('product', '', '', { mode: 'all', branchIds: [branchId] });
      const expectedProduct = expected.records[0];
      expect(expectedProduct?.op).toBe('upsert');
      expect(JSON.parse((await row(restorePhone, 'product', productId)).data)).toEqual(
        expectedProduct?.op === 'upsert' ? JSON.parse(JSON.stringify(expectedProduct.data)) : null
      );
      expect(
        (
          await relayDb.relayRecord.findUnique({
            where: { entity_entityId: { entity: 'product', entityId: ghost } },
          })
        ).op
      ).toBe('delete');
      expect(await pc.product.count()).toBe(1);
      await expectCopyMatchesPc(restorePhone);
    });
    scenario('8 relay dies after commit before acknowledgement, cursor resumes', async () => {
      const before = await pc.syncWorkerState.findUniqueOrThrow({ where: { id: 1 } });
      await pc.product.update({
        where: { id: productId },
        data: { name: 'After relay restart', price: '44.00' },
      });
      killPush = true;
      await worker.syncWorker.cycle();
      await killed;
      expect(killPush).toBe(false);
      expect((await pc.syncWorkerState.findUniqueOrThrow({ where: { id: 1 } })).lastPushedSeq).toBe(
        before.lastPushedSeq
      );
      const port = Number(new URL(relayUrl).port);
      relayApp = relayFactory();
      relayServer = await listen(relayApp, port);
      const state = await cycle();
      await restorePhone.sync();
      expect(BigInt(state.lastPushedSeq)).toBeGreaterThan(BigInt(before.lastPushedSeq));
      expect(
        await relayDb.relayRecord.count({ where: { entity: 'product', entityId: productId } })
      ).toBe(1);
      expect(
        await restorePhone.db.query('SELECT id FROM records WHERE entity=? AND id=?', [
          'product',
          productId,
        ])
      ).toHaveLength(1);
      expect(JSON.parse((await row(restorePhone, 'product', productId)).data).name).toBe(
        'After relay restart'
      );
      expect(
        (await pc.product.findUniqueOrThrow({ where: { id: productId } })).price?.toFixed(2)
      ).toBe('44.00');
      await expectCopyMatchesPc(restorePhone);
    });
  }
);
