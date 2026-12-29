/**
 * Fits a card's text into its fixed print size.
 *
 * A card that already holds everything keeps its usual look. Otherwise the name may take more lines and the text,
 * logos and gaps shrink one step at a time (the `--pricing-card-fit` rules in PricingCard.css) until the whole name,
 * model and details are inside. The barcode never shrinks: its bars are sized for the printer.
 */
const STEPS = [1, 0.92, 0.85, 0.78, 0.71, 0.64, 0.58] as const;
const TEXT = '.pricing-card-title, .pricing-card-model, .pricing-card-centered-meta, .pricing-card-dimensions, .pricing-card-specs, .pricing-card-centered-spec-list';
/** What must be readable for the card to be worth printing. */
const ESSENTIAL = '.pricing-card-title, .pricing-card-model, .pricing-card-centered-meta';

interface Fit { step: number | null; fits: boolean }
/** Copies of a card are all alike, so only the first one is measured. */
const known = new Map<string, Fit>();

/** Answers whether the name, model and barcode are whole on the card as it now stands. */
export function fitCard(card: HTMLElement, key: string): boolean {
  // A card that is not on screen has no size: nothing to measure, and nothing to remember.
  if (!card.offsetHeight) return true;
  const remembered = known.get(key);
  if (remembered) { apply(card, remembered.step); return remembered.fits; }
  const fit = measure(card);
  if (known.size >= 500) known.clear();
  known.set(key, fit);
  return fit.fits;
}

function measure(card: HTMLElement): Fit {
  for (const step of [null, ...STEPS]) {
    apply(card, step);
    if (isWhole(card, TEXT)) return { step, fits: true };
  }
  // The last step is in place: the details may lose their tail, the name, model and barcode may not.
  return { step: STEPS[STEPS.length - 1], fits: isWhole(card, ESSENTIAL) };
}

function apply(card: HTMLElement, step: number | null) {
  if (step === null) { delete card.dataset.fitted; card.style.removeProperty('--pricing-card-fit'); return; }
  card.dataset.fitted = '';
  card.style.setProperty('--pricing-card-fit', String(step));
}

function isWhole(card: HTMLElement, selector: string): boolean {
  const box = card.getBoundingClientRect();
  // The preview is scaled to its pane; one real pixel is this many on screen.
  const pixel = box.height / card.offsetHeight;
  const title = card.querySelector<HTMLElement>('.pricing-card-title');
  // A line's ink can be a hair taller than its box, so two pixels are not a cut line.
  if (title && title.scrollHeight > title.clientHeight + 2) return false;
  for (const text of card.querySelectorAll<HTMLElement>(selector)) {
    const body = text.closest('.pricing-card-body, .pricing-card-centered-body');
    if (body && text.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + pixel) return false;
  }
  return [...card.children].every((section) => section.getBoundingClientRect().bottom <= box.bottom + pixel);
}
