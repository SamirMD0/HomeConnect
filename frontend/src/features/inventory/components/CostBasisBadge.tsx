const labels: Record<string, string> = {
  ACTUAL: 'Actual / فعلية', ESTIMATED: 'Estimated / تقديرية', MIXED: 'Mixed / مختلطة', MISSING: 'Cost missing / التكلفة غير متوفرة',
};
export function CostBasisBadge({basis}: {basis?: string | null}) {
  const color = basis === 'MISSING' ? 'bg-red-50 text-red-800' : basis === 'ESTIMATED' ? 'bg-amber-50 text-amber-900' : 'bg-brand-50 text-brand-800';
  return <span className={`inline-flex flex-wrap rounded-md px-2 py-1 text-xs font-semibold ${color}`}>{labels[basis ?? ''] ?? 'Unavailable / غير متوفر'}</span>;
}
