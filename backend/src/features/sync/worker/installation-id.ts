import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const NOT_MAIN_PC_MESSAGE = 'Another PC is the main PC for the phones.';

export class InstallationIdError extends Error {
  constructor() { super('The installation id file in the config folder cannot be read. Phone sync is stopped.'); }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

function read(file: string) {
  try {
    const id = readFileSync(file, 'utf8').trim();
    if (uuid.test(id)) return id;
  } catch (error) {
    if (code(error) === 'ENOENT') return null;
  }
  // A new id here would silently turn this PC into a stranger to the relay.
  throw new InstallationIdError();
}

/**
 * This installation's id, kept beside production.env and never in the database
 * or a backup. Only an installed PC has one; development runs get none.
 */
export function installationId(env: NodeJS.ProcessEnv = process.env): string | null {
  const directory = env.HOME_CONNECT_CONFIG_DIR;
  if (!directory || env.NODE_ENV !== 'production') return null;
  const file = path.join(directory, 'installation-id');
  const existing = read(file);
  if (existing) return existing;
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(temporary, randomUUID(), { flush: true });
    // A hard link appears whole or not at all, and never replaces another process's id.
    linkSync(temporary, file);
  } catch (error) {
    if (code(error) !== 'EEXIST') throw new InstallationIdError();
  } finally {
    rmSync(temporary, { force: true });
  }
  const created = read(file);
  if (!created) throw new InstallationIdError();
  return created;
}

export function installationHeaders(): Record<string, string> {
  const id = installationId();
  return id ? { 'X-HC-Installation': id } : {};
}
