import { describe, expect, it } from 'vitest';
import { assertAccountingDatabase } from './accounting-database';

describe('accounting fixture target guard', () => {
  it.each([
    '127.0.0.1:55432/homeconnect_ci_phase4_phase5_phase6',
    '127.0.0.1:55433/homeconnect_ci_phase4_phase5_phase6',
    'localhost:5432/homeconnect_ci_phase4_phase5_phase6',
  ])('accepts the disposable accounting database at %s, including the CI service', (target) => {
    expect(() => assertAccountingDatabase('postgresql://u:p@' + target)).not.toThrow();
  });

  it.each([
    'localhost:5433/homeconnect',
    '127.0.0.1:55432/homeconnect',
    '127.0.0.1:5433/homeconnect_ci_phase4_phase5_phase6',
    'remote.example:5432/homeconnect_ci_phase4_phase5_phase6',
    'localhost:5432/homeconnect_test_phase2a',
  ])('refuses %s', (target) => {
    expect(() => assertAccountingDatabase('postgresql://u:p@' + target)).toThrow('disposable accounting test database');
  });

  it('refuses an empty or malformed URL', () => {
    // An empty string, not undefined: undefined falls back to DATABASE_URL, which CI sets to the valid target.
    expect(() => assertAccountingDatabase('')).toThrow('disposable accounting test database');
    expect(() => assertAccountingDatabase('not a url')).toThrow('disposable accounting test database');
  });
});
