import { describe, expect, it } from 'vitest';
import { STATUS_LABELS } from './service-labels';
import { statusMoveOptions } from './service-status';
import type { ServiceJobStatus } from '../types/service.types';

const all = Object.keys(STATUS_LABELS) as ServiceJobStatus[];

describe('status dialog moves', () => {
  it('offers staff "returned to customer" only once the job is ready for pickup', () => {
    expect(statusMoveOptions('READY_FOR_PICKUP', false, all)).toContain('DELIVERED_TO_CUSTOMER');
    expect(statusMoveOptions('IN_WORKSHOP_REPAIR', false, all)).not.toContain('DELIVERED_TO_CUSTOMER');
    for (const status of ['PRODUCT_EXCHANGE', 'NOT_REPAIRABLE', 'CANCELLED'] as ServiceJobStatus[])
      expect(statusMoveOptions('READY_FOR_PICKUP', false, all)).not.toContain(status);
  });
  it('offers an admin every status but the current one and cancelled', () => {
    const options = statusMoveOptions('READY_FOR_PICKUP', true, all);
    expect(options).toEqual(all.filter((value) => value !== 'READY_FOR_PICKUP' && value !== 'CANCELLED'));
  });
});
