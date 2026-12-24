/** Display helpers for an old prepaid purchase. */
import type { KitTone } from '../kit/tone';
import type { PrepaidStatus } from './prepaid';

export function prepaidTone(status: PrepaidStatus): KitTone {
  return status === 'DELIVERED' ? 'success' : status === 'CANCELLED' ? 'neutral' : 'warning';
}
