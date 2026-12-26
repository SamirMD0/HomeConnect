import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { isRecordGone } from '../../lib/record-gone';
import { State } from './TreasuryUI';

/**
 * A read, drawn. A failed background refresh keeps what is already on screen and
 * says so; a record the server refuses (deleted, another branch) is not shown.
 */
export function Loaded<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  const retry = () => void query.refetch();
  if (query.data !== undefined && !(query.isError && isRecordGone(query.error)))
    return (
      <>
        {query.isError && <RefreshFailed onRetry={retry} />}
        {children(query.data)}
      </>
    );
  if (query.isPending) return <State kind="loading" />;
  return <State kind="error" retry={retry} />;
}
