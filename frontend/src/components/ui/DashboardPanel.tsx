import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from './Button';
import { Card } from './Card';

export type PanelStatus = 'loading' | 'error' | 'forbidden' | 'unavailable' | 'empty' | 'no-match';

const MESSAGES: Record<PanelStatus, string> = {
  loading: 'Loading…',
  error: 'Could not load this.',
  forbidden: 'You do not have permission to see this.',
  unavailable: 'Not available right now.',
  empty: 'Nothing recorded yet.',
  'no-match': 'No matches for these filters.',
};

/** Why a panel or list has no figures. Zero is not one of these: it is a value. */
export function PanelState({ status, onRetry, message }: { status: PanelStatus; onRetry?: () => void; message?: string }) {
  return (
    <div role={status === 'error' ? 'alert' : 'status'} className="dashboard-state">
      <p>{message ?? MESSAGES[status]}</p>
      {status === 'error' && onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

interface DashboardPanelProps {
  title: string;
  period: string;
  unit?: string;
  comparison?: string;
  /** The list filtered the same way as this panel. */
  viewAllTo?: string;
  /** Set when there are no figures to draw; leave unset to show `children`. */
  status?: PanelStatus;
  onRetry?: () => void;
  legend?: { label: string; color: string }[];
  /** The plotted figures, for screen readers. */
  values?: { label: string; value: string }[];
  children: React.ReactNode;
}

export function DashboardPanel({ title, period, unit, comparison, viewAllTo, status, onRetry, legend, values, children }: DashboardPanelProps) {
  return (
    <Card dense className="min-w-0">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{[period, unit, comparison].filter(Boolean).join(' · ')}</p>
        </div>
        {viewAllTo && <Link to={viewAllTo} className="no-print shrink-0 text-sm font-semibold text-brand-700 hover:underline">View All</Link>}
      </div>
      {status ? <PanelState status={status} onRetry={onRetry} /> : (
        <>
          {children}
          {legend && (
            <ul className="mt-3 flex flex-wrap gap-3 text-xs text-slate-600">
              {legend.map((item) => (
                <li key={item.label} className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: item.color }} />{item.label}
                </li>
              ))}
            </ul>
          )}
          {values && (
            <table className="sr-only">
              <caption>{title}</caption>
              <tbody>{values.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}</tbody>
            </table>
          )}
        </>
      )}
    </Card>
  );
}
