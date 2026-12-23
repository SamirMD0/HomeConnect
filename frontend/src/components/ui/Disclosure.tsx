import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/cn';

/** Accordion, or a single collapsible section when given one item. */
export function Accordion({ items, multiple = true }: { items: { id: string; title: string; content: React.ReactNode }[]; multiple?: boolean }) {
  const base = useId();
  const [open, setOpen] = useState<string[]>([]);
  return (
    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
      {items.map((item) => {
        const shown = open.includes(item.id);
        return (
          <div key={item.id}>
            <h3>
              <button type="button" aria-expanded={shown} aria-controls={`${base}-${item.id}`}
                onClick={() => setOpen(shown ? open.filter((id) => id !== item.id) : multiple ? [...open, item.id] : [item.id])}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start text-sm font-semibold hover:bg-slate-50">
                {item.title}
                <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 transition-transform', !shown && '-rotate-90 rtl:rotate-90')} />
              </button>
            </h3>
            {shown && <div id={`${base}-${item.id}`} className="px-4 pb-4 text-sm text-slate-700">{item.content}</div>}
          </div>
        );
      })}
    </div>
  );
}

interface Tab { id: string; label: string; content: React.ReactNode }

/** Tabs with arrow, Home and End keys. Controlled with `value`, otherwise remembers its own. */
export function Tabs({ tabs, label, value, onChange }: { tabs: Tab[]; label: string; value?: string; onChange?: (id: string) => void }) {
  const base = useId();
  const [own, setOwn] = useState(tabs[0]?.id);
  const active = tabs.find((tab) => tab.id === (value ?? own)) ?? tabs[0];
  if (!active) return null;

  const select = (id: string) => { setOwn(id); onChange?.(id); };
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const rtl = !!event.currentTarget.closest('[dir="rtl"]');
    const at = tabs.indexOf(active);
    const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : step ? tabs[(at + step + tabs.length) % tabs.length] : undefined;
    if (!next) return;
    event.preventDefault();
    select(next.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[tabs.indexOf(next)]?.focus();
  };

  return (
    <div className="min-w-0">
      <div role="tablist" aria-label={label} onKeyDown={move} className="no-print flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((tab) => (
          <button type="button" role="tab" key={tab.id} id={`${base}-${tab.id}`} aria-controls={`${base}-panel`}
            aria-selected={tab === active} tabIndex={tab === active ? 0 : -1} onClick={() => select(tab.id)}
            className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold', tab === active ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900')}>
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${active.id}`} className="pt-4">{active.content}</div>
    </div>
  );
}

/** A labelled bar; `tone="success"` is for work that is finished or money that is in. */
export function Progress({ label, value, max = 100, tone = 'brand' }: { label: string; value: number; max?: number; tone?: 'brand' | 'success' | 'warning' | 'danger' }) {
  const percent = max > 0 ? Math.round(Math.min(Math.max(value / max, 0), 1) * 100) : 0;
  const fill = { brand: 'bg-brand-600', success: 'bg-green-600', warning: 'bg-amber-500', danger: 'bg-red-600' }[tone];
  return (
    <div>
      <div className="mb-1 flex justify-between gap-3 text-xs text-slate-600"><span>{label}</span><span className="tabular-nums">{percent}%</span></div>
      <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} className="h-2 overflow-hidden rounded-full bg-slate-200">
        <div className={cn('h-full rounded-full', fill)} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
