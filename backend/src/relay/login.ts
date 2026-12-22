import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import express, { type Request, type RequestHandler, type Response } from 'express';
import type { z } from 'zod';
import { normalizeCode } from '../../../shared/code-text';
import { RelayError } from './errors';
import { activateInput, loginInput } from './inputs';
import type { RelayStore } from './store';
import type { UserCipher } from './user-crypto';

const WRONG = 'Wrong username or password.';
/** The same words as the PC uses. */
const INVALID_CODE = 'This code is not valid. Ask the super admin for a new one.';
const NO_BRANCH = 'This account has no branch yet. Ask the super admin to add one on the PC.';
const IP_LIMIT = 20;
const IP_WINDOW_MS = 15 * 60_000;
const MEMORY_MAX = 5000;

/** Minutes to wait after this many wrong passwords in a row: 1, 2, 4, 8, then 15. */
export const waitMinutes = (failures: number) =>
  failures < 5 ? 0 : Math.min(2 ** Math.min(failures - 5, 4), 15);

/** At most `slots` password jobs at once; a short queue, then "Try again". */
export function createGate(slots = 2, queueMax = 10, queueMs = 10_000) {
  let running = 0;
  const queue: Array<() => void> = [];
  const busy = () => new RelayError(503, 'BUSY', 'The server is busy. Try again.');
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running < slots) running++;
    else {
      if (queue.length >= queueMax) throw busy();
      await new Promise<void>((resolve, reject) => {
        const start = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { queue.splice(queue.indexOf(start), 1); reject(busy()); }, queueMs);
        queue.push(start);
      });
    }
    try {
      return await job();
    } finally {
      // A waiting job takes this slot over.
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
}

/** A bounded map that drops expired entries, then the oldest. */
function memory<T>(expired: (value: T, time: number) => boolean) {
  const entries = new Map<string, T>();
  let sweepAt = 0;
  return {
    get: (key: string, time: number) => {
      const value = entries.get(key);
      return value === undefined || expired(value, time) ? undefined : value;
    },
    set: (key: string, value: T, time: number) => {
      if (time >= sweepAt) {
        for (const [name, entry] of entries) if (expired(entry, time)) entries.delete(name);
        sweepAt = time + 60_000;
      }
      if (!entries.has(key) && entries.size >= MEMORY_MAX) entries.delete(entries.keys().next().value!);
      entries.set(key, value);
    },
  };
}

interface LoginOptions {
  store: RelayStore;
  cipher?: UserCipher;
  now: () => number;
  countBody: RequestHandler;
  validate: (schema: z.ZodType, source: 'body') => RequestHandler;
  wake: () => void;
}

export function loginRouter({ store, cipher, now, countBody, validate, wake }: LoginOptions) {
  const gate = createGate();
  const addresses = memory<{ start: number; count: number }>((entry, time) => time - entry.start >= IP_WINDOW_MS);
  // Unknown usernames wait like real ones, so the answers do not say which exist.
  const strangers = memory<{ count: number; until: number; at: number }>((entry, time) => time - entry.at >= 3600_000);
  const salt = randomBytes(16);
  let dummy: Promise<string> | undefined;
  const dummyHash = () => (dummy ??= bcrypt.hash(randomBytes(32).toString('hex'), 12));

  const tooMany = (res: Response, until: number) => {
    res.setHeader('Retry-After', Math.max(1, Math.ceil((until - now()) / 1000)));
    return new RelayError(429, 'RATE_LIMITED', 'Too many tries. Wait and try again.');
  };
  const failed = (req: Request) => {
    const time = now(), ip = req.ip ?? '';
    const entry = addresses.get(ip, time) ?? { start: time, count: 0 };
    addresses.set(ip, { ...entry, count: entry.count + 1 }, time);
    // For checking the proxy setting after a deploy. No name and no address.
    console.info(JSON.stringify({ signInFailed: true,
      forwardedHops: String(req.headers['x-forwarded-for'] ?? '').split(',').filter(Boolean).length,
      client: createHash('sha256').update(salt).update(ip).digest('hex').slice(0, 8) }));
  };

  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Refusals that need no database must not keep it awake.
    res.locals.health = true;
    if (!cipher) return next(new RelayError(503, 'LOGIN_NOT_READY', 'Sign-in is not ready yet. Try again later.'));
    const entry = addresses.get(req.ip ?? '', now());
    if (entry && entry.count >= IP_LIMIT) return next(tooMany(res, entry.start + IP_WINDOW_MS));
    next();
  });
  router.use(countBody, express.json({ limit: '8kb' }));
  const ready: RequestHandler = async (_req, res, next) => {
    res.locals.health = false;
    try {
      if (!(await store.accountsSynced()))
        throw new RelayError(503, 'LOGIN_NOT_READY', 'Sign-in is not ready yet. Try again later.');
      next();
    } catch (error) {
      next(error);
    }
  };

  router.post('/login', validate(loginInput, 'body'), ready, async (req, res) => {
    const { username, password, deviceName } = res.locals.body as z.infer<typeof loginInput>;
    const waiting = async () => {
      const row = await store.accountByUsername(username);
      const until = row ? row.lockedUntil?.getTime() ?? 0 : strangers.get(username, now())?.until ?? 0;
      if (until > now()) throw tooMany(res, until);
      return row;
    };
    await waiting();
    const account = await gate(async () => {
      // Read again: a try that ran while this one queued may have started a wait.
      const row = await waiting();
      const hash = row?.active ? cipher!.decrypt(row.passwordEnc, row.id, 'password') : null;
      const matches = await bcrypt.compare(password, hash ?? await dummyHash());
      if (hash && matches) return row!;
      if (row) await store.loginFailed(row.id, new Date(now()));
      else {
        const count = (strangers.get(username, now())?.count ?? 0) + 1;
        strangers.set(username, { count, until: now() + waitMinutes(count) * 60_000, at: now() }, now());
      }
      failed(req);
      throw new RelayError(401, 'WRONG_CREDENTIALS', WRONG);
    });
    await store.loginSucceeded(account.id);
    if (!account.branchIds.length) throw new RelayError(403, 'NO_BRANCH', NO_BRANCH);
    const token = randomBytes(32).toString('base64url');
    const answer = await store.createLoginDevice(account, newDevice(deviceName, token));
    if (!answer) {
      failed(req);
      throw new RelayError(401, 'WRONG_CREDENTIALS', WRONG);
    }
    wake();
    res.json({ v: 1, ...answer, token });
  });

  router.post('/activate', validate(activateInput, 'body'), ready, async (req, res) => {
    const { username, code, newPassword, deviceName } = res.locals.body as z.infer<typeof activateInput>;
    const invalid = () => {
      failed(req);
      return new RelayError(400, 'INVALID_CODE', INVALID_CODE);
    };
    const { account, passwordEnc } = await gate(async () => {
      // Counted before comparing, and it stays counted.
      const row = await store.countCodeTry(username, new Date(now()));
      const hash = row ? cipher!.decrypt(row.codeEnc, row.id, 'code') : null;
      const matches = await bcrypt.compare(normalizeCode(code), hash ?? await dummyHash());
      if (!row || !hash || !matches) throw invalid();
      // Refused before the code is used up, so it works once a branch is added.
      if (!row.branchIds.length) throw new RelayError(403, 'NO_BRANCH', NO_BRANCH);
      return { account: row, passwordEnc: cipher!.encrypt(await bcrypt.hash(newPassword, 12), row.id, 'password') };
    });
    const token = randomBytes(32).toString('base64url');
    const answer = await store.activateDevice(account, passwordEnc, newDevice(deviceName, token));
    if (!answer) throw invalid();
    wake();
    res.json({ v: 1, ...answer, token });
  });
  return router;
}

const newDevice = (name: string, token: string) =>
  ({ id: randomUUID(), name, tokenSha256: createHash('sha256').update(token).digest('hex') });
