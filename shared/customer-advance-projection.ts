/** The phone rollout adds customer held figures only. New treasury sources,
 * FX snapshots and management report data never travel in legacy envelopes. */
const privateFields = new Set(['advance', 'advances', 'advanceApplications', 'advanceReceived', 'advancesApplied', 'advanceRefunds',
  'advanceHeld', 'advanceHeldUsd', 'fxDifferenceUsd', 'fxOpeningRate', 'balanceByCurrency', 'valuationMethod', 'storeCreditHeld', 'storeCreditHeldUsd']);

export function projectCustomerAdvances(value: unknown, supported: boolean): unknown {
  const visit = (input: unknown, customerHeld = false): unknown => {
    if (Array.isArray(input)) return input.filter(item => !item || typeof item !== 'object'
      || !['ADVANCE_RECEIVED', 'ADVANCE_APPLIED'].includes((item as { type?: string }).type ?? '')).map(item => visit(item, customerHeld));
    if (!input || typeof input !== 'object') return input;
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return input;
    return Object.fromEntries(Object.entries(input).filter(([key]) => !privateFields.has(key)
      || (customerHeld && ['advanceHeld', 'advanceHeldUsd'].includes(key))).map(([key, child]) => [key, visit(child, customerHeld)]));
  };
  const projected = visit(value) as { records?: Array<Record<string, unknown>> } | null;
  const original = value as { records?: Array<{ entity?: string; data?: unknown }> } | null;
  if (supported && Array.isArray(original?.records) && Array.isArray(projected?.records)) {
    projected.records = original.records.map((record, index) => record.entity === 'customer'
      ? { ...projected.records![index], data: visit(record.data, true) } : projected.records![index]);
  }
  return projected;
}
