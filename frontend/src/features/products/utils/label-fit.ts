/**
 * Fits a fixed-size label around its barcode.
 *
 * The bars are sized for the printer and never shrink (see barcode-geometry.ts), so the text gives way instead:
 * the first density at which the barcode is whole is used, and a label that already fits keeps its usual look.
 * The densities are the `[data-density]` rules in index.css.
 */
const DENSITIES = ['', 'tight', 'compact', 'minimal'] as const;
const PX_PER_MM = 96 / 25.4;
/** A printed label is 0.5mm shorter than its page, and nothing may touch the edge. */
const BOTTOM_RESERVE_MM = 1.5;

interface Fit { density: (typeof DENSITIES)[number]; fits: boolean }
/** The copies of a label are all alike, so only the first one is measured. */
const known = new Map<string, Fit>();

export function fitLabel(label: HTMLElement, heightMm: number, key: string): boolean {
  const remembered = known.get(key);
  if (remembered) {
    label.dataset.density = remembered.density;
    return remembered.fits;
  }
  let fit: Fit = { density: 'minimal', fits: false };
  for (const density of DENSITIES) {
    label.dataset.density = density;
    if (barcodeIsWhole(label, heightMm)) { fit = { density, fits: true }; break; }
  }
  // A label that is not on screen has no size yet: do not remember that.
  if (label.offsetHeight > 0) {
    if (known.size >= 500) known.clear();
    known.set(key, fit);
  }
  return fit.fits;
}

function barcodeIsWhole(label: HTMLElement, heightMm: number): boolean {
  const barcode = label.querySelector('.product-label-barcode, .product-label-barcode-text');
  if (!barcode) return true;
  const box = label.getBoundingClientRect();
  // The sheet preview is scaled down to its pane; undo that to measure in millimetres.
  const scale = label.offsetHeight ? box.height / label.offsetHeight : 1;
  const bottomMm = (barcode.getBoundingClientRect().bottom - box.top) / scale / PX_PER_MM;
  return bottomMm <= heightMm - BOTTOM_RESERVE_MM;
}
