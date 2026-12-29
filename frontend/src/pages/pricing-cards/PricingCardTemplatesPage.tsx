import { ArrowRight, GitBranch, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClasses } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { PricingCard } from '../../features/pricing-card/components/PricingCard';
import { thumbnailScale } from '../../features/pricing-card/components/PricingCardThumbnail';
import { AdminOnly, BackButton, paperLabel, ReadState } from '../../features/pricing-card/components/config-parts';
import { usePricingCardTemplates } from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile } from '../../features/pricing-card/hooks/useShopProfile';
import { pricingCardSamples } from '../../features/pricing-card/samples';
import { previewCard } from '../../features/pricing-card/samples/preview';
import { useAuth } from '../../hooks/useAuth';

export function PricingCardTemplatesPage() {
  const { user } = useAuth();
  const templates = usePricingCardTemplates(false);
  const profile = useShopProfile();

  if (user?.role !== 'ADMIN') return <AdminOnly what="Pricing card templates" />;

  const rows = templates.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Pricing card templates" description="Each template sets the size and layout of a printed card. The previews use a sample product."
        actions={<>
          <BackButton to="/pricing-cards" />
          <Link to="/pricing-cards/templates/assignments" className={buttonClasses('secondary')}><GitBranch className="size-4" /> Assignments</Link>
          <Link to="/pricing-cards/templates/new" className={buttonClasses()}><Plus className="size-4" /> New template</Link>
        </>} />

      <ReadState reads={[templates, profile]} loading="Loading templates…" />
      {templates.data && rows.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No templates yet. Add one with New template.</p>}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((template) => {
          const preview = profile.data && previewCard(pricingCardSamples[0]!, template, profile.data);
          return (
            <li key={template.id} className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 ${template.isActive ? 'border-slate-200 bg-white' : 'border-amber-200 bg-amber-50/50'}`}>
              <div className="pricing-card-thumbnail-viewport" aria-hidden="true">
                {preview && (
                  <div className="pricing-card-thumbnail-scale" style={{ transform: `scale(${thumbnailScale(template)})` }}>
                    <PricingCard template={template} shopProfile={profile.data!} product={preview.product} assets={preview.assets} />
                  </div>
                )}
              </div>
              <p className="break-words font-semibold text-slate-900" dir="auto">{template.name}</p>
              <p className="text-xs text-slate-500">
                {paperLabel(template)} · {template.cardWidthMm} × {template.cardHeightMm} mm
                {!template.isActive && <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">Archived</span>}
              </p>
              {template.description && <p className="break-words text-sm text-slate-600" dir="auto">{template.description}</p>}
              <p className="text-xs text-slate-500">Up to {template.featureMax} features · {template.specKeyOrder.length} specification rows · valid {template.defaultValidityDays === null || template.defaultValidityDays === undefined ? 'for the shop default' : `${template.defaultValidityDays} days`}</p>
              <Link to={`/pricing-cards/templates/${template.id}`} className={`${buttonClasses('secondary', 'sm')} mt-auto self-start`}>Edit <ArrowRight className="size-3.5" /></Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
