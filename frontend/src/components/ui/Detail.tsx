import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from './Button';
import { Card } from './Card';
import { formatDisplayDate } from './format';

/** Top of a read view: back to the list as it was, who or what this is, its status, and actions. */
export function DetailHeader({ backTo, backLabel, title, subtitle, status, actions, print }: {
  backTo: string; backLabel: string; title: React.ReactNode; subtitle?: React.ReactNode;
  status?: React.ReactNode; actions?: React.ReactNode; print?: boolean;
}) {
  return (
    <header>
      <Link to={backTo} className="no-print mb-1 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{backLabel}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h1 className="user-text text-xl font-bold text-slate-900">{title}</h1>{status}</div>
          {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
        </div>
        {(actions || print) && (
          <div className="no-print ms-auto flex flex-wrap gap-2">
            {print && <Button variant="secondary" icon={<Printer />} onClick={() => window.print()}>Print</Button>}
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

/** Related facts, read only. Editing happens in a form, not here. */
export function FactGroup({ title, facts }: { title: string; facts: { label: string; value: React.ReactNode }[] }) {
  return (
    <Card dense>
      <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-xs text-slate-500">{fact.label}</dt>
            <dd className="user-text text-sm font-medium text-slate-900">{fact.value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function ActivityList({ items }: { items: { id: string; title: string; date: string; detail?: React.ReactNode }[] }) {
  return (
    <ol className="space-y-3 border-s border-slate-300 ps-4">
      {items.map((item) => (
        <li key={item.id}>
          <p className="text-sm font-semibold text-slate-900">{item.title}</p>
          <time dateTime={item.date} className="text-xs text-slate-500">{formatDisplayDate(item.date)}</time>
          {item.detail && <div className="user-text text-sm text-slate-700">{item.detail}</div>}
        </li>
      ))}
    </ol>
  );
}
