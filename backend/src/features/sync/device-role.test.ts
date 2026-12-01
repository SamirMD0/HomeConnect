import { describe, expect, it } from 'vitest';
import { deviceRole } from './device-role';

describe('device role sent to the relay and the phone', () => {
  it('pairs an accountant as an employee, never as an admin', () => {
    expect(deviceRole('ADMIN')).toBe('ADMIN');
    expect(deviceRole('EMPLOYEE')).toBe('EMPLOYEE');
    expect(deviceRole('ACCOUNTANT')).toBe('EMPLOYEE');
  });
});
