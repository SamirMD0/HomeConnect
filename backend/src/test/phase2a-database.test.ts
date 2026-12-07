import { describe, expect, it } from 'vitest';
import { assertPhase2aDatabase } from './phase2a-database';
describe('Phase 2A fixture target guard', () => {
  it.each(['localhost:5433/homeconnect_test_phase2a', '127.0.0.1:55432/homeconnect_ci_phase4_phase5_phase6', '127.0.0.1:55433/homeconnect_ci_phase4_phase5_phase6', 'localhost:5432/homeconnect_ci_phase4_phase5_phase6'])('accepts the specific local fixture target %s', target => {
    expect(() => assertPhase2aDatabase('postgresql://' + target)).not.toThrow();
  });
  it.each(['127.0.0.1:55432/homeconnect', '127.0.0.1:55432/homeconnect_test_phase1copy', 'remote.example:55432/homeconnect_ci_phase4_phase5_phase6', '127.0.0.1:5433/homeconnect_ci_phase4_phase5_phase6', '127.0.0.1:55432/another_test_database'])('refuses any other target %s', target => {
    expect(() => assertPhase2aDatabase('postgresql://' + target)).toThrow('local Phase 2A test database');
  });
});
