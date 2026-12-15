import { describe, expect, it } from 'vitest';
import { recordsInput, snapshotPageInput } from './inputs';
import { ADMIN_ONLY_ENTITIES } from '../../../shared/admin-only-records';

describe('admin-only relay records', () => {
  const base = { id: '11111111-1111-4111-8111-111111111111', branchId: null, op: 'upsert' as const, data: {}, minRole: null };
  it('stores cheques and the owner figures for admins only, even when marked for everyone', () => {
    for (const entity of ['cheque', 'treasury_summary', 'owner_today', 'report', 'user']) {
      expect(recordsInput.parse({ pcSeq: '1', records: [{ ...base, entity }] }).records[0].minRole).toBe('ADMIN');
      expect(snapshotPageInput.parse({ snapshotId: base.id, records: [{ ...base, entity }] }).records[0].minRole).toBe('ADMIN');
    }
    expect(recordsInput.parse({ pcSeq: '1', records: [{ ...base, entity: 'product' }] }).records[0].minRole).toBeNull();
    expect(recordsInput.parse({ pcSeq: '1', records: [{ ...base, entity: 'cheque', op: 'delete', data: undefined }] }).records[0].minRole).toBe('ADMIN');
    expect(ADMIN_ONLY_ENTITIES).toEqual(expect.arrayContaining(['cheque', 'treasury_summary', 'owner_today']));
  });
});
