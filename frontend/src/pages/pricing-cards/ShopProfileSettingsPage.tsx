import { useState, type ChangeEvent } from 'react';
import { Building2, Image as ImageIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import {
  AdminOnly, BackButton, ChangedMeanwhile, clashingFields, mergeUntouched, FieldProblem, fileToBase64, imageFileProblem,
  inputClass, LeaveDialog, numberProblem, ReadState, SafeImage, SaveProblem,
} from '../../features/pricing-card/components/config-parts';
import { usePricingCardTemplates } from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile, useUpdateShopProfile, useUpdateShopProfileLogo } from '../../features/pricing-card/hooks/useShopProfile';
import type {
  CurrencyDisplayMode,
  PricingCardRolloutMode,
  ShopProfile,
  UpdateShopProfileInput,
  UpdateShopProfileLogoInput,
} from '../../features/pricing-card/types/pricing-card.types';
import { useAuth } from '../../hooks/useAuth';

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

const rolloutOptions: Array<{ value: PricingCardRolloutMode; label: string; hint: string }> = [
  { value: 'LEGACY_ONLY', label: 'Legacy labels only', hint: 'Price cards are hidden everywhere.' },
  { value: 'BOTH', label: 'Both label and pricing card', hint: 'Staff choose at each print.' },
  { value: 'TEMPLATE_ONLY', label: 'Pricing cards only', hint: 'Old labels are hidden.' },
];

export function ShopProfileSettingsPage() {
  const { user } = useAuth();
  const profile = useShopProfile();
  const templates = usePricingCardTemplates(true);
  const updateProfile = useUpdateShopProfile();
  const updateLogo = useUpdateShopProfileLogo();
  const once = useSingleSubmit();

  const [seen, setSeen] = useState(profile.data);
  const [base, setBase] = useState<FormState | null>(() => profile.data ? formOf(profile.data) : null);
  const [form, setForm] = useState<FormState>(() => profile.data ? formOf(profile.data) : emptyForm);
  const [pendingLogo, setPendingLogo] = useState<PendingLogo | null>(null);
  const [logoError, setLogoError] = useState('');
  const [changed, setChanged] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);

  // A newer profile fills only the fields nobody has typed in.
  if (profile.data && profile.data !== seen) {
    const next = formOf(profile.data);
    setForm((current) => mergeUntouched(current, base, next));
    setBase(next);
    setSeen(profile.data);
  }

  const dirty = Boolean(profile.data && isDirty(form, profile.data));
  const leave = useLeaveWarning(dirty || pendingLogo !== null);

  if (user?.role !== 'ADMIN') return <AdminOnly what="Shop profile" />;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));
  const problems = {
    name: form.name.trim() ? '' : 'Enter the shop name',
    currency: /^[A-Z]{3}$/.test(form.currencyCode) ? '' : 'Enter the 3-letter currency code, for example USD',
    days: numberProblem(form.defaultCardValidityDays, { min: 0, max: 3650, integer: true }),
  };
  const invalid = Boolean(seen) && Object.values(problems).some(Boolean);
  const archivedDefault = Boolean(form.defaultPricingCardTemplateId && templates.data
    && !templates.data.some((template) => template.id === form.defaultPricingCardTemplateId));

  const onLogoFile = (event: ChangeEvent<HTMLInputElement>) => {
    setLogoError('');
    setPendingLogo(null);
    const file = event.target.files?.[0];
    if (!file) return;
    const wrong = imageFileProblem(file, LOGO_TYPES);
    if (wrong) { setLogoError(wrong); return; }
    void fileToBase64(file).then(
      (dataBase64) => setPendingLogo({ dataBase64, mimeType: file.type as PendingLogo['mimeType'], previewUrl: `data:${file.type};base64,${dataBase64}`, byteSize: file.size }),
      () => setLogoError('This file could not be read.'),
    );
  };

  /** What the server holds now; a failed check stops the save and says why. */
  const latest = async () => {
    const answer = await profile.refetch();
    if (answer.isError || !answer.data) throw answer.error;
    return answer.data;
  };

  const saveDetails = once(async () => {
    if (!profile.data || !base || invalid) return;
    setChanged(null); setProblem(null);
    try {
      const fresh = formOf(await latest());
      const clashes = clashingFields(form, base, fresh);
      if (clashes.length) {
        setForm((current) => ({ ...current, ...Object.fromEntries(clashes.map((key) => [key, fresh[key]])) }));
        setChanged('The shop profile');
        return;
      }
      const changes = detailChanges(form, profile.data);
      if (Object.keys(changes).length === 0) { toast('No changes to save'); return; }
      await updateProfile.mutateAsync(changes);
      toast.success('Shop profile updated');
    } catch (error) {
      setProblem(error);
    }
  });

  const saveLogo = once(async () => {
    if (!pendingLogo || !profile.data) return;
    setChanged(null); setProblem(null);
    try {
      const shown = profile.data.logoDataUrl;
      if ((await latest()).logoDataUrl !== shown) { setChanged('The logo'); return; }
      await updateLogo.mutateAsync(logoUploadInput(pendingLogo));
      setPendingLogo(null);
      toast.success('Shop logo updated');
    } catch (error) {
      setProblem(error);
    }
  });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Shop profile" description="Name, logo, currency and the defaults every printed price card uses." actions={<BackButton to="/pricing-cards" leave={leave} />} />
      <LeaveDialog leave={leave} />
      <ReadState reads={[profile, templates]} loading="Loading shop profile…" />
      <ChangedMeanwhile what={changed} />
      <SaveProblem error={problem} />

      {profile.data && (
        <>
          <section aria-labelledby="details-heading" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2"><Building2 className="h-5 w-5 text-slate-500" /><h2 id="details-heading" className="text-lg font-semibold text-slate-900">Details</h2></div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Shop name" problem={problems.name}><input type="text" dir="auto" value={form.name} onChange={(event) => set('name', event.target.value)} maxLength={120} aria-invalid={Boolean(problems.name)} className={inputClass} /></Field>
              <Field label="Tagline"><input type="text" dir="auto" value={form.tagline} onChange={(event) => set('tagline', event.target.value)} maxLength={240} className={inputClass} /></Field>
              <Field label="Currency code" problem={problems.currency}><input type="text" value={form.currencyCode} onChange={(event) => set('currencyCode', event.target.value.toUpperCase())} maxLength={3} aria-invalid={Boolean(problems.currency)} className={`${inputClass} font-mono uppercase`} /></Field>
              <Field label="Currency display">
                <select value={form.currencyDisplay} onChange={(event) => set('currencyDisplay', event.target.value as CurrencyDisplayMode)} className={inputClass}>
                  <option value="SYMBOL">Symbol only ($)</option>
                  <option value="CODE">Code only (USD)</option>
                  <option value="SYMBOL_AND_CODE">Symbol and code ($ USD)</option>
                </select>
              </Field>
              <Field label="Default pricing card template">
                <select value={form.defaultPricingCardTemplateId} onChange={(event) => set('defaultPricingCardTemplateId', event.target.value)} className={inputClass}>
                  <option value="">None</option>
                  {(templates.data ?? []).map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
                  {archivedDefault && <option value={form.defaultPricingCardTemplateId}>(archived template)</option>}
                </select>
              </Field>
              <Field label="Default valid-until days" problem={problems.days}><input type="number" min={0} max={3650} value={form.defaultCardValidityDays} onChange={(event) => set('defaultCardValidityDays', event.target.value)} aria-invalid={Boolean(problems.days)} className={inputClass} /></Field>
              <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-800 md:col-span-2">
                <legend className="px-1 font-medium">What staff can print</legend>
                {rolloutOptions.map((option) => (
                  <label key={option.value} className="flex items-start gap-3">
                    <input type="radio" name="rolloutMode" value={option.value} checked={form.pricingCardRolloutMode === option.value} onChange={() => set('pricingCardRolloutMode', option.value)} className="mt-1" />
                    <span><span className="font-medium">{option.label}</span><span className="block text-xs text-slate-500">{option.hint}</span></span>
                  </label>
                ))}
              </fieldset>
              <label className="flex items-center gap-2 text-sm text-slate-800 md:col-span-2">
                <input type="checkbox" checked={form.snapshotPrintedCards} onChange={(event) => set('snapshotPrintedCards', event.target.checked)} />
                Snapshot every printed card, to reprint it and check it later
              </label>
            </div>
            <SaveRow onSave={saveDetails} disabled={!dirty || invalid || updateProfile.isPending} label={updateProfile.isPending ? 'Saving…' : 'Save details'} />
          </section>

          <section aria-labelledby="logo-heading" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2"><ImageIcon className="h-5 w-5 text-slate-500" /><h2 id="logo-heading" className="text-lg font-semibold text-slate-900">Logo</h2></div>
            <div className="flex flex-wrap items-start gap-6">
              <figure className="flex h-24 w-40 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-1 text-center">
                {pendingLogo
                  ? <SafeImage src={pendingLogo.previewUrl} alt="New logo preview" className="max-h-full max-w-full" />
                  : profile.data.logoDataUrl
                    ? <SafeImage src={profile.data.logoDataUrl} alt={`${profile.data.name} logo`} className="max-h-full max-w-full" />
                    : <span className="text-xs text-slate-400">No logo</span>}
              </figure>
              <div className="min-w-0 flex-1 space-y-2">
                <input type="file" aria-label="Logo file" accept={LOGO_TYPES.join(',')} onChange={onLogoFile} className="block max-w-full text-sm" />
                <p className="text-xs text-slate-500">PNG, JPEG or WEBP, up to 512 KB. Each template sets the printed size.</p>
                <FieldProblem message={logoError} />
              </div>
            </div>
            <SaveRow onSave={saveLogo} disabled={!pendingLogo || updateLogo.isPending} label={updateLogo.isPending ? 'Uploading…' : 'Save logo'} />
          </section>
        </>
      )}
    </div>
  );
}

function formOf(profile: ShopProfile): FormState {
  return {
    name: profile.name,
    tagline: profile.tagline ?? '',
    currencyCode: profile.currencyCode,
    currencyDisplay: profile.currencyDisplay,
    defaultPricingCardTemplateId: profile.defaultPricingCardTemplateId ?? '',
    defaultCardValidityDays: String(profile.defaultCardValidityDays),
    snapshotPrintedCards: profile.snapshotPrintedCards,
    pricingCardRolloutMode: profile.pricingCardRolloutMode,
  };
}

interface FormState {
  name: string;
  tagline: string;
  currencyCode: string;
  currencyDisplay: CurrencyDisplayMode;
  defaultPricingCardTemplateId: string;
  defaultCardValidityDays: string;
  snapshotPrintedCards: boolean;
  pricingCardRolloutMode: PricingCardRolloutMode;
}

interface PendingLogo {
  dataBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  previewUrl: string;
  byteSize: number;
}

export function logoUploadInput(logo: PendingLogo): UpdateShopProfileLogoInput {
  return { dataBase64: logo.dataBase64, mimeType: logo.mimeType };
}

const emptyForm: FormState = {
  name: '', tagline: '', currencyCode: 'USD', currencyDisplay: 'SYMBOL',
  defaultPricingCardTemplateId: '', defaultCardValidityDays: '30',
  snapshotPrintedCards: true, pricingCardRolloutMode: 'BOTH',
};

function Field({ label, problem, children }: { label: string; problem?: string; children: React.ReactNode }) {
  return (
    <label className="min-w-0 space-y-1 text-sm text-slate-700">
      <span className="block font-medium">{label}</span>
      {children}
      <FieldProblem message={problem} />
    </label>
  );
}

function SaveRow({ onSave, disabled, label }: { onSave: () => void; disabled: boolean; label: string }) {
  return (
    <div className="flex justify-end border-t border-slate-100 pt-3">
      <Button onClick={onSave} disabled={disabled}>{label}</Button>
    </div>
  );
}

export function detailChanges(form: FormState, current: { name: string; tagline: string | null; currencyCode: string; currencyDisplay: CurrencyDisplayMode; defaultPricingCardTemplateId: string | null; defaultCardValidityDays: number; snapshotPrintedCards: boolean; pricingCardRolloutMode: PricingCardRolloutMode }): Partial<UpdateShopProfileInput> {
  const changes: Partial<UpdateShopProfileInput> = {};
  const trimmedName = form.name.trim();
  if (trimmedName !== current.name) changes.name = trimmedName;
  const nextTagline = form.tagline.trim() === '' ? null : form.tagline.trim();
  if (nextTagline !== current.tagline) changes.tagline = nextTagline;
  if (form.currencyCode !== current.currencyCode) changes.currencyCode = form.currencyCode;
  if (form.currencyDisplay !== current.currencyDisplay) changes.currencyDisplay = form.currencyDisplay;
  const nextTemplate = form.defaultPricingCardTemplateId === '' ? null : form.defaultPricingCardTemplateId;
  if (nextTemplate !== current.defaultPricingCardTemplateId) changes.defaultPricingCardTemplateId = nextTemplate;
  const nextValidity = Number(form.defaultCardValidityDays);
  if (Number.isFinite(nextValidity) && nextValidity !== current.defaultCardValidityDays) changes.defaultCardValidityDays = nextValidity;
  if (form.snapshotPrintedCards !== current.snapshotPrintedCards) changes.snapshotPrintedCards = form.snapshotPrintedCards;
  if (form.pricingCardRolloutMode !== current.pricingCardRolloutMode) changes.pricingCardRolloutMode = form.pricingCardRolloutMode;
  return changes;
}

export function isDirty(form: FormState, current: { name: string; tagline: string | null; currencyCode: string; currencyDisplay: CurrencyDisplayMode; defaultPricingCardTemplateId: string | null; defaultCardValidityDays: number; snapshotPrintedCards: boolean; pricingCardRolloutMode: PricingCardRolloutMode }): boolean {
  return Object.keys(detailChanges(form, current)).length > 0;
}
