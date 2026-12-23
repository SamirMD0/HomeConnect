import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, Info, XCircle } from 'lucide-react';
import { cn } from '../../lib/cn';

const ALERTS = {
  info: ['border-brand-200 bg-brand-50 text-brand-900', Info],
  success: ['border-green-200 bg-green-50 text-green-900', CheckCircle2],
  warning: ['border-amber-200 bg-amber-50 text-amber-900', AlertTriangle],
  danger: ['border-red-200 bg-red-50 text-red-900', XCircle],
} as const;

export function Alert({ tone = 'info', title, children }: { tone?: keyof typeof ALERTS; title: string; children?: React.ReactNode }) {
  const [classes, Icon] = ALERTS[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex gap-2 rounded-lg border p-3 text-sm', classes)}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0"><p className="font-semibold">{title}</p>{children && <div>{children}</div>}</div>
    </div>
  );
}

/** A small picture, or initials when there is none. */
export function Avatar({ name, src }: { name: string; src?: string | null }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => (word ? [...word][0] : '')).join('').toUpperCase() || '?';
  if (src) return <img src={src} alt={name} className="size-8 shrink-0 rounded-lg object-cover" />;
  return (
    <span role="img" aria-label={name} className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-500/15 text-xs font-bold text-brand-700">
      {initials}
    </span>
  );
}

/** The emphasised first column: picture or initials, the name, and a muted second line. */
export function NameCell({ name, secondary, src }: { name: string; secondary?: React.ReactNode; src?: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name} src={src} />
      <span className="min-w-0">
        <strong className="user-text block font-semibold text-slate-900" dir="auto">{name}</strong>
        {secondary && <span className="block text-xs text-slate-500">{secondary}</span>}
      </span>
    </span>
  );
}

export function Breadcrumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="no-print">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-slate-500">
        {items.map((item, index) => (
          <li key={item.label} className="flex items-center gap-1">
            {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />}
            {item.to ? <Link to={item.to} className="hover:text-brand-700 hover:underline">{item.label}</Link>
              : <span aria-current="page" className="text-slate-700">{item.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function ButtonGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="inline-flex [&>*:not(:first-child)]:-ms-px [&>*:not(:first-child)]:rounded-s-none [&>*:not(:last-child)]:rounded-e-none">
      {children}
    </div>
  );
}
