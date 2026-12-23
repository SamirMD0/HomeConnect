import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportSummary } from './components/ProductCsvImportDialog';
import type { ProductImportPreview } from './types/product.types';

describe('import preview summary', () => {
  it('shows each count from the preview under its own label', () => {
    const preview = {
      counts: { total: 7, ready: 4, invalid: 1, quantity: 25, missingUnits: 3, costMissing: 2, needsReview: 0 },
      rows: [
        { status: 'CONFLICT', suggestedDecision: { action: 'MERGE' } },
        { status: 'CONFLICT' },
      ],
    } as unknown as ProductImportPreview;
    const html = renderToStaticMarkup(<ImportSummary preview={preview} saved={20} skipped={5} />);
    const tiles = Object.fromEntries([...html.matchAll(/<p[^>]*>([^<]+)<\/p><p[^>]*>(\d+)<\/p>/g)].map((match) => [match[1], Number(match[2])]));
    expect(tiles).toEqual({
      'Products in file': 7, 'Total units in file': 25, 'Units to be saved': 20, 'Units skipped': 5,
      'Missing units in file': 3, 'New product': 4, 'Existing product': 1, 'Needs review': 1, 'Has an error': 1, 'Cost missing': 2,
    });
  });
});
