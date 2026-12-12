import { formatBusinessDate } from '../../customer-financial/utils/financial-format';
import { useContext } from 'react';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
import { CostBasisBadge } from '../../inventory/components/CostBasisBadge';

export function CostReportMetadata({
  from,
  to,
  scope,
  basis,
}: {
  from: string;
  to: string;
  scope?: { mode: string; branchIds: string[]; includeUnassigned?: boolean };
  basis?: string;
}) {
  const context = useContext(BranchScopeContext);
  const branch =
    scope?.mode === 'all'
      ? 'All branches / كل الفروع'
      : scope?.branchIds
          .map((id) => context?.branches.find((branch) => branch.id === id)?.name ?? id)
          .join(', ') ||
        context?.selectedBranch?.name ||
        'Current branch / الفرع الحالي';
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
      <p>
        <strong>
          Reporting period /{' '}
          <span lang="ar" dir="rtl">
            الفترة
          </span>
          :
        </strong>{' '}
        <bdi>
          {formatBusinessDate(from)} → {formatBusinessDate(to)}
        </bdi>
      </p>
      <p>
        <strong>
          Currency /{' '}
          <span lang="ar" dir="rtl">
            العملة
          </span>
          :
        </strong>{' '}
        <bdi>USD</bdi>
      </p>
      <p>
        <strong>
          Branch scope /{' '}
          <span lang="ar" dir="rtl">
            الفروع
          </span>
          :
        </strong>{' '}
        <bdi>{branch}</bdi>
        {scope?.includeUnassigned && ' · Unassigned / غير موزع'}
      </p>
      {basis && <CostBasisBadge basis={basis} />}
    </div>
  );
}
