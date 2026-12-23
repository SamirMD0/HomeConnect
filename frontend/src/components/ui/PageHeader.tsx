import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Download, Plus, Printer } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../shadcn/popover';
import { cn } from '../../lib/cn';
import { Button, buttonClasses } from './Button';
import { RowMenuList, type RowMenuItem } from './RowMenu';
import { BilingualLabel, type BilingualText } from './BilingualLabel';

function isBilingual(value: React.ReactNode | BilingualText): value is BilingualText {
  return typeof value === 'object' && value !== null && 'en' in value && 'ar' in value;
}

export interface PageHeaderProps {
  title: React.ReactNode | BilingualText;
  description?: React.ReactNode;
  /** Right-aligned slot for primary page actions. */
  actions?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  /** Adds Print, which prints the page without its controls. */
  print?: boolean;
  /** Adds the Export dropdown with these choices. */
  exports?: RowMenuItem[];
  /** Adds the primary "Add New" action: a link with `to`, else a button. */
  addNew?: { label?: string; to?: string; onClick?: () => void };
}

function ExportMenu({ items }: { items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={buttonClasses('secondary')}>
          <Download aria-hidden="true" className="size-4" />Export<ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 border-0 p-0">
        <RowMenuList items={items} label="Export" onPick={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Standard page title block. Every page should use this rather than declaring
 * its own heading markup — per-page improvisation is what makes an app look
 * assembled rather than designed.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  actions,
  icon,
  className,
  print,
  exports,
  addNew,
}) => (
  <div className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
    <div className="flex min-w-0 items-start gap-3">
      {icon && (
        <span
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-brand-700 [&>svg]:h-5 [&>svg]:w-5"
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <div className="min-w-0">
        <h1 className="text-xl font-bold leading-tight tracking-tight text-slate-900">
          {isBilingual(title) ? <BilingualLabel label={title} compact /> : title}
        </h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
    </div>
    {(actions || print || exports || addNew) && (
      <div className="no-print ms-auto flex max-w-full shrink-0 flex-wrap items-center gap-2">
        {actions}
        {print && <Button variant="secondary" icon={<Printer />} onClick={() => window.print()}>Print</Button>}
        {exports && <ExportMenu items={exports} />}
        {addNew && (addNew.to
          ? <Link to={addNew.to} onClick={addNew.onClick} className={buttonClasses()}><Plus aria-hidden="true" className="size-4" />{addNew.label ?? 'Add New'}</Link>
          : <Button icon={<Plus />} onClick={addNew.onClick}>{addNew.label ?? 'Add New'}</Button>)}
      </div>
    )}
  </div>
);
