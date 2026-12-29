// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fitCard } from './card-fit';

/** A card 100 px high whose name takes `namePx` at full size and shrinks with the fit step. */
function card(namePx: number, linesCut = false) {
  const root = document.body.appendChild(document.createElement('article'));
  root.innerHTML = '<section class="pricing-card-body"><h2 class="pricing-card-title">Name</h2></section>';
  const [body, title] = [root.querySelector('section')!, root.querySelector('h2')!];
  const box = (bottom: number) => ({ top: 0, bottom, height: bottom }) as DOMRect;
  const step = () => Number(root.style.getPropertyValue('--pricing-card-fit') || 1);
  Object.defineProperty(root, 'offsetHeight', { value: 100 });
  root.getBoundingClientRect = () => box(100);
  body.getBoundingClientRect = () => box(60);
  title.getBoundingClientRect = () => box(namePx * step());
  Object.defineProperty(title, 'clientHeight', { get: () => 20 });
  Object.defineProperty(title, 'scrollHeight', { get: () => linesCut && root.dataset.fitted === undefined ? 40 : 20 });
  return root;
}
afterEach(() => { document.body.innerHTML = ''; });

describe('fitCard', () => {
  it('leaves a card that already fits exactly as it is', () => {
    const root = card(50);
    expect(fitCard(root, 'fits')).toBe(true);
    expect(root.dataset.fitted).toBeUndefined();
    expect(root.getAttribute('style') ?? '').toBe('');
  });

  it('lets a shortened name take more lines before anything shrinks', () => {
    const root = card(50, true);
    expect(fitCard(root, 'lines')).toBe(true);
    expect(root.style.getPropertyValue('--pricing-card-fit')).toBe('1');
  });

  it('shrinks step by step until the whole name is inside, and gives its copies the same size', () => {
    expect(fitCard(card(75), 'shrinks')).toBe(true);
    const copy = card(75);
    expect(fitCard(copy, 'shrinks')).toBe(true);
    expect(copy.style.getPropertyValue('--pricing-card-fit')).toBe('0.78');
  });

  it('answers no when even the smallest size cuts the name', () => {
    expect(fitCard(card(200), 'never')).toBe(false);
  });
});
