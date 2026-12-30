import React from 'react';
import { formatDateTime } from '../../../../../shared/money-format';
import { Button } from '../../../components/ui/Button';
import { useServiceAudit } from '../hooks/useServiceJobs';
import { auditNote, auditTitle, FIELD_LABELS, fieldValue } from '../utils/service-text';

export const ServiceJobAuditList: React.FC<{ serviceJobId: string }> = ({ serviceJobId }) => {
  const audit = useServiceAudit(serviceJobId, true);
  const retry = () => void (audit.data ? audit.fetchNextPage() : audit.refetch());
  if (audit.isLoading) return <p role="status" className="text-sm text-slate-500">Loading history...</p>;
  if (!audit.data) {
    return (
      <p role="alert" className="text-sm text-red-700">
        The change history could not be loaded. <button type="button" className="font-semibold underline" onClick={retry}>Retry</button>
      </p>
    );
  }
  const entries = audit.data.pages.flat();
  if (!entries.length) return <p className="text-sm text-slate-500">No history entries.</p>;
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {entries.map((entry) => {
          const note = auditNote(entry);
          // A new job has nothing before it: only what was entered, without internal record links.
          const created = entry.action === 'CREATE';
          const changed = Object.keys(entry.afterValues ?? {})
            .filter((field) => (entry.beforeValues?.[field] ?? null) !== (entry.afterValues[field] ?? null))
            .filter((field) => !(created && field.endsWith('Id')));
          return (
            <li key={entry.id} className="border-s-2 border-brand-300 ps-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-slate-800">{auditTitle(entry.action)}</p>
                <time className="text-xs text-slate-500">{formatDateTime(entry.changedAt)}</time>
              </div>
              <p className="text-xs text-slate-500">{entry.changedByName} ({entry.changedByUsername})</p>
              {note && <p className="user-text text-sm text-slate-600" dir="auto"><span className="font-medium">Note:</span> {note}</p>}
              <div className="mt-1 grid gap-0.5 text-xs">
                {changed.map((field) => (
                  <p key={field} className="break-words">
                    <span className="font-medium">{FIELD_LABELS[field] ?? 'Other'}:</span>{' '}
                    {!created && <><bdi dir="auto">{fieldValue(field, entry.beforeValues?.[field])}</bdi> → </>}<bdi dir="auto">{fieldValue(field, entry.afterValues[field])}</bdi>
                  </p>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      {audit.isError && <p role="alert" className="text-sm text-red-700">Older changes could not be loaded.</p>}
      {audit.hasNextPage && <Button variant="secondary" size="sm" isLoading={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>Show older changes</Button>}
    </div>
  );
};
