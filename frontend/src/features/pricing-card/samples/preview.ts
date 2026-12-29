import type { PricingCardTemplate, ShopProfile } from '../types/pricing-card.types';
import type { PricingCardSample } from './sample-types';

/**
 * A sample product as this template and this shop would print it: the features
 * the template allows, its specification rows in its order, and the shop's own
 * logo (never the sample one, which would not print).
 */
export function previewCard(
  sample: PricingCardSample,
  template: Pick<PricingCardTemplate, 'featureMax' | 'specKeyOrder'>,
  shopProfile: Pick<ShopProfile, 'logoDataUrl'>,
) {
  const specs = sample.product.resolvedSpecs ?? [];
  return {
    product: {
      ...sample.product,
      features: sample.product.features?.slice(0, template.featureMax),
      resolvedSpecs: template.specKeyOrder.flatMap((key) => specs.filter((spec) => spec.canonicalKey === key)),
    },
    assets: { ...sample.assets, companyLogoUrl: shopProfile.logoDataUrl ?? null },
  };
}
