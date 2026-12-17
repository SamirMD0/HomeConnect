import { beforeEach, describe, it, expect, vi } from 'vitest';
import type { LocalDb } from './local-db';
const state = vi.hoisted(() => ({
  db: null as LocalDb | null,
  bytes: new Uint8Array([1, 2, 3]),
  remove: vi.fn(),
}));
vi.mock('expo-file-system', () => ({
  File: class {
    async bytes() {
      return state.bytes;
    }
  },
}));
vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file://cache/',
  deleteAsync: state.remove,
}));
vi.mock('./expo-db', () => ({ openLocalDb: async () => state.db }));
import { memoryDb } from './testing/memory-db';
import { saveAction, photoFiles, cleanOutbox, listOutbox } from './outbox';
import { OutboxSender } from './outbox-sender';
const input = {
  owner: 'device:user',
  submissionKey: 'bill',
  branchId: 'branch',
  type: 'supplier_bill.upload' as const,
  payload: { supplierId: 'supplier' },
  summary: 'Bill · Supplier',
  photo: { uri: 'file://cache/ImageManipulator/photo.jpg', mime: 'image/jpeg' },
};
beforeEach(async () => {
  state.db = await memoryDb();
  state.bytes = new Uint8Array([1, 2, 3]);
  state.remove.mockClear();
});
describe('encrypted outbox photo persistence', () => {
  it('stores bytes and the queued action in one transaction, then removes only the scratch source', async () => {
    const db = state.db!;
    const saved = await saveAction(db, input, { uuid: () => 'bill' });
    expect(saved.photo_path).toBe('cipher-photo:bill');
    expect(await photoFiles.read(saved.photo_path!)).toEqual(
      state.bytes
    );
    expect(state.remove).toHaveBeenCalledWith(input.photo.uri, { idempotent: true });
    await db.exec("UPDATE outbox SET local_status='failed'");
    await cleanOutbox(db);
    expect(await db.query('SELECT id FROM cloud_photos')).toEqual([{ id: 'bill' }]);
    await db.exec("UPDATE outbox SET local_status='applied'");
    await cleanOutbox(db);
    expect(await db.query('SELECT * FROM cloud_photos')).toEqual([]);
  });
  it('rolls the photo back if saving the action fails and leaves the source available for retry', async () => {
    const payload: Record<string, unknown> = {};
    payload.self = payload;
    await expect(
      saveAction(state.db!, { ...input, payload }, { uuid: () => 'bill' })
    ).rejects.toThrow();
    expect(await state.db!.query('SELECT * FROM cloud_photos')).toEqual([]);
    expect(await state.db!.query('SELECT * FROM outbox')).toEqual([]);
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('rejects oversized photos before queuing an incomplete action', async () => {
    state.bytes = new Uint8Array(2 * 1024 * 1024 + 1);
    await expect(saveAction(state.db!, input, { uuid: () => 'bill' })).rejects.toThrow('2 MB');
    expect(await state.db!.query('SELECT * FROM outbox')).toEqual([]);
  });
  it('uploads a repair photo for a job the PC already has, where Blob refuses byte arrays as on the phone', async () => {
    // React Native's Blob throws on ArrayBuffer parts. Wrapping the saved bytes in one
    // left every cloud photo in awaiting_photo, retried forever as "no connection".
    const RealBlob = globalThis.Blob;
    class PhoneBlob extends RealBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        if (parts?.some((part) => part instanceof ArrayBuffer || ArrayBuffer.isView(part)))
          throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
        super(parts, options);
      }
    }
    globalThis.Blob = PhoneBlob as typeof Blob;
    try {
      state.bytes = new Uint8Array([255, 216, 255, 224, 7, 8]);
      const db = state.db!;
      const job = '11111111-2222-3333-4444-555555555555';
      await saveAction(db, { ...input, submissionKey: 'job-photo', type: 'service_job.photo',
        payload: { serviceJobId: job, stage: 'intake' }, summary: 'Repair photo 1 · SV-2026-0027' }, { uuid: () => 'photo-action' });
      const sent: { path: string; body?: unknown }[] = [];
      const request = vi.fn(async (path: string, init?: RequestInit) => {
        sent.push({ path, body: init?.body });
        if (init?.method === 'POST') return { status: 'awaiting_photo' };
        if (init?.method === 'PUT') return { id: 'photo-action', size: 6 };
        return [];
      });
      await new OutboxSender(db, 'device:user', request).sync();
      const post = sent.find((call) => call.path === '/actions');
      expect(JSON.parse(String(post?.body))).toMatchObject({ type: 'service_job.photo', payload: { serviceJobId: job, stage: 'intake' },
        photo: { mime: 'image/jpeg', size: 6 } });
      const put = sent.find((call) => call.path === '/actions/photo-action/blob');
      expect(put?.body).toEqual(state.bytes);
      const [row] = await listOutbox(db);
      expect([row?.local_status, row?.last_error]).toEqual(['pending', null]);
    } finally {
      globalThis.Blob = RealBlob;
    }
  });
});
