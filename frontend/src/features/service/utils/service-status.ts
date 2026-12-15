import { ServiceJobStatus } from '../types/service.types';
export const FINAL_SERVICE_STATUSES: ServiceJobStatus[] = ['DELIVERED_TO_CUSTOMER','PRODUCT_EXCHANGE','CANCELLED','NOT_REPAIRABLE'];
export function serviceStatusTone(status: ServiceJobStatus) {
  if (status === 'CANCELLED' || status === 'NOT_REPAIRABLE') return 'red';
  if (status === 'DELIVERED_TO_CUSTOMER' || status === 'PRODUCT_EXCHANGE' || status === 'READY_FOR_PICKUP') return 'green';
  if (status === 'SENT_TO_COMPANY' || status === 'COMPANY_HOME_MAINTENANCE' || status === 'WAITING_FOR_PART') return 'amber';
  return 'blue';
}

/**
 * The moves the status dialog offers. Admins: any status but the current one and
 * cancelled (it has its own button). Staff: the open statuses, plus returned to
 * customer once the job is ready for pickup (the PC's staff hand-back).
 */
export function statusMoveOptions(current: ServiceJobStatus, isAdmin: boolean, all: ServiceJobStatus[]): ServiceJobStatus[] {
  const options = isAdmin
    ? all.filter((value) => value !== 'CANCELLED')
    : [...all.filter((value) => !FINAL_SERVICE_STATUSES.includes(value)), ...(current === 'READY_FOR_PICKUP' ? (['DELIVERED_TO_CUSTOMER'] as ServiceJobStatus[]) : [])];
  return options.filter((value) => value !== current);
}
