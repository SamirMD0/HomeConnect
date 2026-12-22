import { z } from 'zod';
import { isUserScopedEntity } from '../../../shared/user-scoped-records';
import { isAdminOnlyEntity } from '../../../shared/admin-only-records';

// UUID-shaped, not strictly RFC 4122: PostgreSQL accepts any 8-4-4-4-12 hex id,
// and real shop data has branch ids whose variant digit is not 8, 9, a or b.
const uuid = z.guid().transform(value => value.toLowerCase());

export const MAX_BLOB_BYTES = 2 * 1024 * 1024;
export const blobInput = z.custom<Buffer>(value => Buffer.isBuffer(value) && value.length > 0 && value.length <= MAX_BLOB_BYTES);
export const imageMime = z.enum(['image/jpeg', 'image/png', 'image/webp']);
export const emptyInput = z.object({});
export const deviceStatusInput = z.object({
  pinSet: z.boolean(),
  lastUnlockAt: z.iso.datetime({ offset: true }).nullable(),
}).strict();
export const idInput = z.object({ id: uuid });
export const cursor = z.string().max(64).regex(/^\d+$/);
const record = z.object({
  minRole: z.literal('ADMIN').nullable().optional(),
  entity: z.string().min(1).max(100), id: uuid,
  branchId: uuid.nullable(), op: z.enum(['upsert', 'delete']), data: z.json().optional(),
  /** Only this user's phones receive the record. */
  userId: uuid.nullable().optional(),
}).refine(value => value.op === 'delete' || value.data !== undefined, 'Upserts require data')
  // Fails closed: a user's own records never go out without their owner.
  .refine(value => value.op === 'delete' || !isUserScopedEntity(value.entity) || Boolean(value.userId), 'User records require their user')
  .transform(value=>({...value,minRole:isAdminOnlyEntity(value.entity)?'ADMIN' as const:value.minRole??null}));
export const recordsInput = z.object({ pcSeq: cursor, records: z.array(record).max(500) });
export const snapshotBeginInput = z.object({ snapshotId: uuid, pcSeq: cursor, expectedPcSeq: cursor });
export const snapshotPageInput = z.object({ snapshotId: uuid, records: z.array(record).max(200) });
export const snapshotFinishInput = z.object({ snapshotId: uuid });
export const claimInput = z.object({ limit: z.number().int().min(1).max(50).default(50) });
export const resultInput = z.object({ status: z.enum(['applied', 'refused', 'failed']), result: z.json() });
export const deviceInput = z.object({
  id: uuid, userId: uuid, userName: z.string().min(1).max(200),
  role: z.enum(['ADMIN', 'EMPLOYEE']).default('EMPLOYEE'),
  branchIds: z.array(uuid).max(100), name: z.string().min(1).max(200),
  tokenSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
const account = z.object({
  id: uuid, username: z.string().min(1).max(200), fullName: z.string().max(200),
  role: z.enum(['ADMIN', 'ACCOUNTANT', 'EMPLOYEE']), branchIds: z.array(uuid).max(100), active: z.boolean(),
  /** Sent together, only by a PC that knows phone sign-in; see `replaceUsers`. */
  passwordHash: z.string().min(1).max(100).nullable().optional(),
  codeHash: z.string().min(1).max(100).nullable().optional(),
  codeExpiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  credentialVersion: z.number().int().min(1).max(2147483647).optional(),
}).strict();
/** The PC's complete account list. */
export const usersInput = z.object({ users: z.array(account).max(1000) }).strict();
export type AccountInput = z.infer<typeof account>;
export const announcedInput = z.object({ ids: z.array(uuid).max(200) }).strict();
const username = z.string().trim().min(1).max(200);
const deviceName = z.string().trim().min(1).max(200);
export const loginInput = z.object({ username, password: z.string().min(1).max(200), deviceName }).strict();
/** The new password follows the PC's own rule. */
export const activateInput = z.object({
  username, code: z.string().min(1).max(40), newPassword: z.string().min(8).max(200), deviceName,
}).strict();
export const recordsQuery = z.object({
  after: cursor.default('0').refine(value => BigInt(value) <= 9223372036854775807n),
  limit: z.coerce.number().int().min(1).max(500).default(500),
  fullCopy: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  snapshotHorizon: cursor.refine(value => BigInt(value) <= 9223372036854775807n).optional(),
}).refine(value => value.fullCopy
  ? BigInt(value.after) === 0n || value.snapshotHorizon !== undefined
  : value.snapshotHorizon === undefined, 'Full-copy continuation requires its snapshot horizon');
export const actionInput = z.object({
  id: uuid, type: z.string().min(1).max(100), branchId: uuid,
  payload: z.json().refine(value => Buffer.byteLength(JSON.stringify(value), 'utf8') <= 256 * 1024, 'Payload exceeds 256 KB'),
  createdAt: z.iso.datetime({ offset: true }),
  photo: z.object({ mime: imageMime, size: z.number().int().min(1).max(MAX_BLOB_BYTES) }).optional(),
});
export const actionsQuery = z.object({
  ids: z.string().max(3700).transform(value => value.split(','))
    .pipe(z.array(uuid).min(1).max(100)),
});
export type RecordsInput = z.input<typeof recordsInput>;
export type DeviceInput = z.input<typeof deviceInput>;
export type ActionInput = z.infer<typeof actionInput>;
export type ResultInput = z.infer<typeof resultInput>;
