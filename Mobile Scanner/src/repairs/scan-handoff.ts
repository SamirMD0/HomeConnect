/**
 * The scanner hands a product back to the repair screen that opened it. The
 * product sits here until that screen takes it (once), keyed by who asked.
 */
export type ScanPurpose = 'repair' | 'warranty' | 'transfer' | 'move';
export interface ScannedDevice { id: string; name: string; model: string | null; brand: string | null; barcode: string | null }

const waiting = new Map<ScanPurpose, ScannedDevice>();
export const isScanPurpose = (value: unknown): value is ScanPurpose => value === 'repair' || value === 'warranty' || value === 'transfer' || value === 'move';
export function handBack(purpose: ScanPurpose, device: ScannedDevice) {
  waiting.set(purpose, device);
}
export function takeScanned(purpose: ScanPurpose) {
  const device = waiting.get(purpose) ?? null;
  waiting.delete(purpose);
  return device;
}
