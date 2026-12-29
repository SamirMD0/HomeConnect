/** Small parts shared by the price card configuration and print pages. English only. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, buttonClasses } from '../../../components/ui/Button';
import { ConfirmPopup } from '../../../components/ui/ConfirmPopup';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';
import { ReadProblem, SaveError } from '../../treasury/extras-page';
import { useBackOr } from '../../products/hooks/useBackOr';

export const inputClass = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 aria-[invalid=true]:border-red-500';

export function BackButton({ to, leave }: { to: string; leave?: { ask: (go: () => void) => void } }) {
  const back = useBackOr(to);
  return <Button variant="secondary" icon={<ArrowLeft />} onClick={() => leave ? leave.ask(back) : back()}>Back</Button>;
}

/** English wording for a save that was refused or never answered. */
export function SaveProblem({ error }: { error: unknown }) {
  return <SaveError error={error} failed="Could not save" lostTitle="It may have been saved" lostText="No answer from the server. Reload the page and check before saving again." />;
}

export function AdminOnly({ what }: { what: string }) {
  return (
    <div className="mx-auto max-w-3xl space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-6 text-amber-900">
      <h1 className="text-xl font-semibold">{what} is admin-only</h1>
      <Link to="/products" className={buttonClasses('secondary')}>Go to Products</Link>
    </div>
  );
}

interface Read {
  data?: unknown;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  refetch?: () => unknown;
}

/** Paper in plain words, never the stored code. */
export const paperLabel = (template: { paperMode: string; paperSize?: string | null }) =>
  template.paperMode === 'SHEET' ? `${template.paperSize === 'LETTER' ? 'Letter' : 'A4'} sheet` : 'Single sticker';

/** Keeps what was typed and takes the newer value everywhere else. */
export function mergeUntouched<T extends object>(current: T, base: T | null, next: T): T {
  if (!base) return next;
  return Object.fromEntries((Object.keys(next) as Array<keyof T>)
    .map((key) => [key, current[key] !== base[key] ? current[key] : next[key]])) as T;
}

/** The fields somebody else changed to something other than what was typed here. */
export function clashingFields<T extends object>(current: T, base: T, fresh: T): Array<keyof T> {
  return (Object.keys(fresh) as Array<keyof T>)
    .filter((key) => current[key] !== base[key] && fresh[key] !== base[key] && fresh[key] !== current[key]);
}

/** Loading, a failed read with Retry, or old figures marked as old. Never an empty list in their place. */
export function ReadState({ reads, loading, gone, back }: {
  reads: Read[]; loading: string; gone?: string; back?: { to: string; label: string };
}) {
  const failed = reads.filter((read) => read.isError);
  const retry = () => { failed.forEach((read) => { void read.refetch?.(); }); };
  const missing = failed.find((read) => !read.data);
  if (missing) return <ReadProblem englishOnly error={missing.error} retry={retry} goneText={gone} back={back} />;
  if (failed.length) return <RefreshFailed englishOnly onRetry={retry} />;
  if (reads.some((read) => read.isLoading)) return <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">{loading}</p>;
  return null;
}

export function LeaveDialog({ leave }: { leave: { asking: boolean; cancel: () => void; confirm: () => void } }) {
  return leave.asking
    ? <ConfirmPopup title="Leave this page?" message="Your unsaved changes will be lost." onCancel={leave.cancel} onConfirm={leave.confirm} />
    : null;
}

/** Said after a save found that somebody else changed the same thing first. */
export function ChangedMeanwhile({ what }: { what: string | null }) {
  return what
    ? <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{what} was changed by someone else while you were editing. Check the values shown, then save again.</p>
    : null;
}

export function FieldProblem({ message }: { message?: string }) {
  return message ? <span role="alert" className="block text-xs font-semibold text-red-700">{message}</span> : null;
}

export interface NumberRange { min: number; max: number; integer?: boolean; optional?: boolean }

export function numberProblem(text: string, { min, max, integer, optional }: NumberRange): string {
  if (optional && text.trim() === '') return '';
  const value = Number(text);
  const ok = text.trim() !== '' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
  return ok ? '' : `Enter ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}`;
}

/** Keeps what was typed; only a valid number reaches the form, and a wrong one is said beside the field. */
export function NumberInput({ value, onValue, onProblem, name, step, ...range }: NumberRange & {
  value: number | null; onValue: (value: number | null) => void;
  onProblem: (name: string, bad: boolean) => void; name: string; step?: string;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [seen, setSeen] = useState(value);
  if (!Object.is(seen, value)) {
    setSeen(value);
    if (value !== (text.trim() === '' ? null : Number(text))) setText(value === null ? '' : String(value));
  }
  const problem = numberProblem(text, range);
  useEffect(() => { onProblem(name, Boolean(problem)); return () => onProblem(name, false); }, [name, problem, onProblem]);
  return (
    <>
      <input type="number" aria-label={name} aria-invalid={Boolean(problem)} step={step} min={range.min} max={range.max} value={text} className={inputClass}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (!numberProblem(next, range)) onValue(next.trim() === '' ? null : Number(next));
        }} />
      <FieldProblem message={problem} />
    </>
  );
}

/** Which number fields are wrong right now; saving waits for all of them. */
export function useFieldProblems() {
  const [bad, setBad] = useState<string[]>([]);
  const report = useCallback((name: string, isBad: boolean) => {
    setBad((current) => current.includes(name) === isBad ? current : isBad ? [...current, name] : current.filter((entry) => entry !== name));
  }, []);
  return { report, any: bad.length > 0 };
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export const MAX_LOGO_BYTES = 512 * 1024;

/** The reason a picked image cannot be sent, or '' when it can. */
export function imageFileProblem(file: File, types: readonly string[]): string {
  if (!types.includes(file.type)) return `Choose a ${types.map((type) => type.split('/')[1]!.toUpperCase()).join(', ')} image.`;
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_LOGO_BYTES) return 'The image must be 512 KB or smaller.';
  return '';
}

/** An image that no longer loads says so instead of showing a broken picture. */
export function SafeImage({ src, alt, className, fallback = 'Image cannot be shown' }: { src: string; alt: string; className?: string; fallback?: ReactNode }) {
  const [broken, setBroken] = useState<string | null>(null);
  return broken === src
    ? <span className="text-xs text-amber-700">{fallback}</span>
    : <img src={src} alt={alt} className={className} onError={() => setBroken(src)} />;
}
