import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, GripVertical } from 'lucide-react';
import { IconButton } from './Button';
import { Modal } from './Modal';

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, setState] = useState('');
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('Copied');
    } catch {
      setState('Could not copy');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState(''), 2000);
  };
  return (
    <span className="no-print inline-flex items-center gap-1">
      <IconButton size="sm" label={label} icon={state === 'Copied' ? <Check /> : <Copy />} onClick={() => void copy()} />
      <span role="status" className="text-xs text-slate-600">{state}</span>
    </span>
  );
}

/** A list the user orders by dragging, with the up and down buttons, or with Alt and the arrow keys. */
export function ReorderList({ items, onChange, label }: { items: { id: string; label: string }[]; onChange: (ids: string[]) => void; label: string }) {
  const dragged = useRef<string | null>(null);
  const move = (id: string, to: number) => {
    const ids = items.map((item) => item.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    onChange(ids);
  };
  return (
    <ul aria-label={label} className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
      {items.map((item, index) => (
        <li key={item.id} draggable tabIndex={0}
          onDragStart={() => { dragged.current = item.id; }}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => { event.preventDefault(); if (dragged.current) move(dragged.current, index); dragged.current = null; }}
          onKeyDown={(event) => {
            if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
            event.preventDefault();
            move(item.id, index + (event.key === 'ArrowUp' ? -1 : 1));
          }}
          className="flex items-center gap-2 px-3 py-2 text-sm">
          <GripVertical aria-hidden="true" className="size-4 shrink-0 cursor-grab text-slate-400" />
          <span className="min-w-0 flex-1">{item.label}</span>
          <IconButton size="sm" label={`Move ${item.label} up`} icon={<ChevronUp />} disabled={index === 0} onClick={() => move(item.id, index - 1)} />
          <IconButton size="sm" label={`Move ${item.label} down`} icon={<ChevronDown />} disabled={index === items.length - 1} onClick={() => move(item.id, index + 1)} />
        </li>
      ))}
    </ul>
  );
}

export function RangeSlider({ label, value, min, max, step = 1, onChange, format = String }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; format?: (value: number) => string;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      <span className="flex justify-between gap-3"><span>{label}</span><span className="tabular-nums">{format(value)}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={format(value)}
        onChange={(event) => onChange(Number(event.target.value))} className="mt-2 w-full accent-brand-600" />
    </label>
  );
}

/** A full-size picture over the page; `src={null}` is closed. */
export function Lightbox({ src, title, onClose }: { src: string | null; title: string; onClose: () => void }) {
  return (
    <Modal isOpen={!!src} onClose={onClose} title={title} size="xl">
      {src && <img src={src} alt={title} className="mx-auto max-h-[70vh] w-auto max-w-full object-contain" />}
    </Modal>
  );
}
