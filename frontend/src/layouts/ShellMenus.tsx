import React from 'react';
import { AppWindow, Check, ChevronDown, LayoutPanelLeft, LockKeyhole } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover';
import { cn } from '../lib/cn';
import { APPLICATIONS } from './navigation';

const modes = {
  standard: ['Standard', 'عادي'],
  mini: ['Mini', 'مصغّر'],
  hover: ['Hover', 'توسيع عند المرور'],
  hidden: ['Hidden', 'مخفي'],
  full: ['Full Width', 'عرض كامل'],
} as const;

export type LayoutMode = keyof typeof modes;
export interface ShellPreferences {
  mode: LayoutMode;
  rtl: boolean;
}
export type SetShell = (change: Partial<ShellPreferences>) => void;

export function readPreferences(key: string): ShellPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (typeof saved?.mode === 'string' && Object.prototype.hasOwnProperty.call(modes, saved.mode)) {
      return { mode: saved.mode, rtl: saved.rtl === true };
    }
  } catch {
    // Storage may be unavailable.
  }
  return { mode: 'standard', rtl: false };
}

const row = 'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-brand-500';
const lock = <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />;

function LockedList({ entries, rtl }: { entries: typeof APPLICATIONS.children; rtl: boolean }) {
  const [calls, setCalls] = React.useState(false);
  return (
    <ul className="ms-4 border-s border-slate-300/70 ps-1">
      {entries.map(({ label, children }) => (
        <li key={label.en}>
          {children ? (
            <>
              <button type="button" className={row} aria-expanded={calls}
                aria-label={rtl ? 'المكالمات، مقفلة' : 'Calls, locked'} onClick={() => setCalls(!calls)}>
                <span className="flex-1 text-start">{rtl ? label.ar : label.en}</span>
                {lock}
                <ChevronDown aria-hidden="true" className={cn('size-4', !calls && '-rotate-90 rtl:rotate-90')} />
              </button>
              {calls && <LockedList entries={children} rtl={rtl} />}
            </>
          ) : (
            <button type="button" disabled className="flex w-full items-center justify-between gap-1 px-3 py-1.5 text-start text-[13px] text-slate-500">
              {rtl ? label.ar : label.en}{lock}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ShellMenus({ collapsed, mode, rtl, change }: ShellPreferences & { collapsed: boolean; change: SetShell }) {
  const [open, setOpen] = React.useState<'apps' | 'layouts' | null>(null);
  return (['apps', 'layouts'] as const).map((id) => {
    const apps = id === 'apps';
    const Icon = apps ? AppWindow : LayoutPanelLeft;
    const title = apps ? APPLICATIONS.label[rtl ? 'ar' : 'en'] : rtl ? 'التخطيطات' : 'Layouts';
    const label = apps ? title + (rtl ? '، مقفلة' : ', locked') : title;
    const toggle = () => setOpen(open === id ? null : id);
    const content = apps ? <LockedList entries={APPLICATIONS.children} rtl={rtl} /> : (
      <div className="ms-4 border-s border-slate-300/70 ps-1">
        {(Object.keys(modes) as LayoutMode[]).map((choice) => (
          <button type="button" key={choice} className={row} aria-pressed={mode === choice}
            onClick={() => { setOpen(null); change({ mode: choice }); }}>
            {modes[choice][rtl ? 1 : 0]}
            {mode === choice && <Check aria-hidden="true" className="ms-auto size-4 text-brand-600" />}
          </button>
        ))}
        <button type="button" className={row} aria-pressed={rtl} onClick={() => change({ rtl: !rtl })}>
          RTL {rtl && <Check aria-hidden="true" className="ms-auto size-4 text-brand-600" />}
        </button>
      </div>
    );

    if (collapsed) return (
      <Popover key={id} open={open === id} onOpenChange={(next) => setOpen(next ? id : null)}>
        <PopoverTrigger asChild>
          <button type="button" title={label} aria-label={label} className={cn(row, 'relative justify-center py-2.5')}>
            <Icon className="size-[18px]" aria-hidden="true" />
            {apps && <span className="absolute end-0 top-0">{lock}</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent side={rtl ? 'left' : 'right'} align="start" dir={rtl ? 'rtl' : 'ltr'}
          className="max-h-[85vh] w-64 overflow-y-auto p-2">
          <p className="px-3 py-2 text-sm font-semibold">{label}</p>{content}
        </PopoverContent>
      </Popover>
    );
    return (
      <div key={id}>
        <button type="button" className={row} aria-label={label} aria-expanded={open === id} onClick={toggle}>
          <Icon className="size-[18px]" aria-hidden="true" />
          <span className="flex-1 text-start">{title}</span>
          {apps && lock}
          <ChevronDown aria-hidden="true" className={cn('size-4', open !== id && '-rotate-90 rtl:rotate-90')} />
        </button>
        {open === id && content}
      </div>
    );
  });
}
