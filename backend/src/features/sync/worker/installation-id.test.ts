import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InstallationIdError, installationId } from './installation-id';

describe('installation id', () => {
  let directory: string;
  beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'hc-install-')); });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));
  const installed = () => ({ HOME_CONNECT_CONFIG_DIR: directory, NODE_ENV: 'production' });

  it('gives development runs no id and creates no file', () => {
    expect(installationId({ HOME_CONNECT_CONFIG_DIR: directory, NODE_ENV: 'development' })).toBeNull();
    expect(installationId({ NODE_ENV: 'production' })).toBeNull();
    expect(readdirSync(directory)).toEqual([]);
  });
  it('is created once and stays the same across restarts', () => {
    const first = installationId(installed());
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(installationId(installed())).toBe(first);
    expect(readdirSync(directory)).toEqual(['installation-id']);
  });
  it.each(['', 'not-an-id'])('stops on a damaged file (%j) instead of making a new id', content => {
    writeFileSync(path.join(directory, 'installation-id'), content);
    expect(() => installationId(installed())).toThrow(InstallationIdError);
    expect(() => installationId(installed())).toThrow(InstallationIdError);
  });
});
