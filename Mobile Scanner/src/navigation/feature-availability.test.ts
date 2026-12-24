import { describe, expect, it } from 'vitest';
import { featureAvailable, unavailableMessage, type GatedFeature } from './feature-availability';

const cloudOnly: GatedFeature[] = ['repairs', 'customerPayment'];
const wifiOnly: GatedFeature[] = ['receive', 'adjust', 'supplierInvoice', 'prepaidNew', 'statement', 'prepaidList', 'supplierPurchases'];

describe('one rule for the Home grid and the screens', () => {
  it('shows cloud-only features only when paired with the cloud', () => {
    for (const feature of cloudOnly) {
      expect(featureAvailable(feature, { mode: 'cloud', role: 'EMPLOYEE' })).toBe(true);
      expect(featureAvailable(feature, { mode: 'lan', role: 'ADMIN' })).toBe(false);
      expect(unavailableMessage(feature, 'lan')).toBe('Pair this phone with the cloud to use this.');
    }
  });
  it('shows shop Wi-Fi features only on the shop Wi-Fi', () => {
    for (const feature of wifiOnly) {
      expect(featureAvailable(feature, { mode: 'lan', role: 'EMPLOYEE' })).toBe(true);
      expect(featureAvailable(feature, { mode: 'cloud', role: 'ADMIN' })).toBe(false);
      expect(unavailableMessage(feature, 'cloud')).toBe('Available on the shop Wi-Fi.');
    }
  });
  it('shows deposits to everyone, on the shop Wi-Fi and away', () => {
    for (const mode of ['cloud', 'lan']) for (const role of ['ADMIN', 'EMPLOYEE', 'ACCOUNTANT']) expect(featureAvailable('deposits', { mode, role })).toBe(true);
  });
  it('keeps stock count for admins on the shop Wi-Fi', () => {
    expect(featureAvailable('count', { mode: 'lan', role: 'ADMIN' })).toBe(true);
    expect(featureAvailable('count', { mode: 'lan', role: 'EMPLOYEE' })).toBe(false);
    expect(featureAvailable('count', { mode: 'cloud', role: 'ADMIN' })).toBe(false);
    expect(featureAvailable('count', { mode: 'lan' })).toBe(false);
  });
});
