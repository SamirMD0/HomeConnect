import { retainDecisions } from './ProductCsvImportDialog';
import { describe, expect, it } from 'vitest';
import {
  canMergeProductImportRow,
  validProductImportDecision,
  importCategoryGroups,
  importFamilySections,
  suggestedCategoryMappings,
  suggestedImportDecisions,
  invalidRowResolved,
} from './ProductCsvImportDialog';
import type { Category } from '../../categories/categories';
import type { ProductImportPreview, ProductImportPreviewRow } from '../types/product.types';

const conflictRow: ProductImportPreviewRow = {
  rowNumber: 1,
  family: 'ELECTRONICS',
  externalCode: '43S5K',
  description: 'TCL TV',
  quantity: 3,
  costUsd: null,
  categoryId: null,
  issues: [],
  status: 'CONFLICT',
  conflicts: [{ kind: 'EXTERNAL_CODE', message: 'Already exists', productId: 'product-1' }],
  matches: [],
};

describe('product CSV conflict decisions', () => {
  it('uses logical families even when the CSV puts a product in the wrong family', () => {
    const preview = {
      rows: [{ ...conflictRow, family: 'BEAUTY', description: 'DSP BLENDER' }],
    } as ProductImportPreview;
    expect(importFamilySections(preview)[0].family).toBe('Small Appliances');
  });

  it('automatically assigns the detected category only within its correct family', () => {
    const preview = {
      rows: [{ ...conflictRow, family: 'HOME APPLIANCES', description: 'DSP HAIR DRYER' }],
    } as ProductImportPreview;
    const categories = [
      { id: 'beauty', name: 'Beauty', parentId: null, assignable: false },
      { id: 'home', name: 'Home Appliances', parentId: null, assignable: false },
      { id: 'ac', name: 'Air Conditioners', parentId: 'home', assignable: true },
      { id: 'wrong-dryer', name: 'Hair Dryers', parentId: 'home', assignable: true },
      { id: 'dryer', name: 'Hair Dryers', parentId: 'beauty', assignable: true },
    ] as Category[];
    expect(suggestedCategoryMappings(preview, categories)).toEqual({ 'type:Hair Dryers': 'dryer' });
  });
  it('splits every family into its product types even when an older preview has only families', () => {
    const preview = {
      families: ['HOME APPLIANCES', 'BEAUTY'],
      rows: [
        { ...conflictRow, family: 'HOME APPLIANCES', description: 'TCL REFRIGERATOR' },
        { ...conflictRow, family: 'HOME APPLIANCES', description: 'LG WASHING MACHINE' },
        { ...conflictRow, family: 'HOME APPLIANCES', description: 'AGI FREEZER' },
        { ...conflictRow, family: 'BEAUTY', description: 'DSP HAIR DRYER' },
        { ...conflictRow, family: 'BEAUTY', description: 'VGR TRIMMER' },
      ],
    } as ProductImportPreview;
    const sections = importFamilySections(preview);
    expect(
      sections.map(({ family, groups }) => [family, groups.map((group) => group.label)])
    ).toEqual([
      ['Home Appliances', ['Refrigerators', 'Washing Machines', 'Freezers']],
      ['Beauty', ['Hair Dryers', 'Trimmers & Shavers']],
    ]);
    expect(importCategoryGroups(preview)).toHaveLength(5);
  });
  it('shows product types in category mapping instead of source families', () => {
    const groups = [
      { key: 'type:Refrigerators', label: 'Refrigerators', suggestedCategory: 'Refrigerators' },
    ];
    expect(
      importCategoryGroups({
        families: ['HOME APPLIANCES'],
        categoryGroups: groups,
      } as ProductImportPreview)
    ).toEqual(groups);
  });
  it('never treats an unresolved conflict as complete', () => {
    expect(validProductImportDecision(conflictRow)).toBe(false);
    expect(validProductImportDecision(conflictRow, { rowNumber: 1, action: 'MERGE' })).toBe(false);
  });

  it('requires a fresh preview for a separate product and a target for a merge', () => {
    expect(
      validProductImportDecision(conflictRow, {
        rowNumber: 1,
        action: 'CREATE',
        externalCode: '43S5K',
      })
    ).toBe(false);
    expect(
      validProductImportDecision(conflictRow, {
        rowNumber: 1,
        action: 'CREATE',
        externalCode: '43S5K-SECOND',
      })
    ).toBe(false);
    expect(
      validProductImportDecision(conflictRow, {
        rowNumber: 1,
        action: 'MERGE',
        targetProductId: 'product-1',
      })
    ).toBe(true);
  });

  it('allows an explicit manual exclusion but never performs one implicitly', () => {
    expect(validProductImportDecision(conflictRow, { rowNumber: 1, action: 'EXCLUDE' })).toBe(true);
  });

  it('requires a different CSV target when combining duplicate rows', () => {
    expect(validProductImportDecision(conflictRow, { rowNumber: 1, action: 'COMBINE' })).toBe(
      false
    );
    expect(
      validProductImportDecision(conflictRow, {
        rowNumber: 1,
        action: 'COMBINE',
        targetRowNumber: 1,
      })
    ).toBe(false);
    expect(
      validProductImportDecision(conflictRow, {
        rowNumber: 1,
        action: 'COMBINE',
        targetRowNumber: 2,
      })
    ).toBe(true);
  });

  it('requires a re-check after changing a name for a name-only duplicate conflict', () => {
    const nameConflict = {
      ...conflictRow,
      conflicts: [{ kind: 'NAME_MODEL' as const, message: 'Same name and model' }],
    };
    expect(
      validProductImportDecision(nameConflict, {
        rowNumber: 1,
        action: 'CREATE',
        name: 'TCL TV - showroom',
      })
    ).toBe(false);
  });

  it('offers merge only when the backend found an existing product', () => {
    expect(canMergeProductImportRow(conflictRow)).toBe(false);
    expect(
      canMergeProductImportRow({
        ...conflictRow,
        matches: [
          {
            id: 'product-1',
            sku: 'HC-1',
            name: 'Existing TV',
            model: '43S5K',
            brand: 'TCL',
            isActive: true,
            trackStock: true,
            stockQuantity: 2,
            hasOpeningBalance: true,
          },
        ],
      })
    ).toBe(true);
  });
});

describe('organized CSV helpers', () => {
  const categories = [
    { id: 'home', name: 'Home Appliances', parentId: null, assignable: false },
    { id: 'kitchen', name: 'Kitchenware', parentId: null, assignable: false },
    { id: 'ac', name: 'Air Conditioners', parentId: 'home', assignable: true },
    { id: 'fridge', name: 'Refrigerators', parentId: 'home', assignable: true },
    { id: 'cool-home', name: 'Heating & Cooling', parentId: 'home', assignable: true },
    { id: 'pots-home', name: 'Pots', parentId: 'home', assignable: true },
    { id: 'pots-kitchen', name: 'Pots', parentId: 'kitchen', assignable: true },
  ] as Category[];
  const organized = (description: string, categoryCandidates: string[]) =>
    ({ ...conflictRow, description, categoryCandidates, layout: 'ORGANIZED' }) as ProductImportPreviewRow;

  it('tries category, then sub-family, then family, then the guessed type', () => {
    const preview = {
      rows: [
        organized('Haier Refrigerator', ['Refrigerators', 'Refrigeration', 'Home Appliances']),
        organized('Fan heater', ['Patio Heaters', 'Heating & Cooling', 'Home Appliances']),
        organized('Midea Split AC 12000 BTU', ['Split Air Conditioners', 'Climate', 'Home Appliances']),
        organized('Mystery item', ['Needs Identification', 'Unspecified', 'Home Appliances']),
      ],
    } as ProductImportPreview;
    expect(suggestedCategoryMappings(preview, categories)).toEqual({
      'csv:Refrigerators > Refrigeration > Home Appliances': 'fridge',
      'csv:Patio Heaters > Heating & Cooling > Home Appliances': 'cool-home',
      'csv:Split Air Conditioners > Climate > Home Appliances': 'ac',
    });
  });

  it('prefers the category under the file family when names repeat', () => {
    const preview = { rows: [organized('Steel pot', ['Pots', 'Cookware', 'Kitchenware'])] } as ProductImportPreview;
    expect(suggestedCategoryMappings(preview, categories)).toEqual({ 'csv:Pots > Cookware > Kitchenware': 'pots-kitchen' });
  });

  it('follows the full family, sub-family and category path', () => {
    const tree = [
      { id: 'home', name: 'Home Appliances', parentId: null, assignable: false },
      { id: 'home-other', name: 'Unspecified', parentId: 'home', assignable: false },
      { id: 'home-needs', name: 'Needs Identification', parentId: 'home-other', assignable: true },
      { id: 'water', name: 'Water Dispensers', parentId: 'home', assignable: false },
      { id: 'water-leaf', name: 'Water Dispensers', parentId: 'water', assignable: true },
      { id: 'small', name: 'Small Appliances', parentId: null, assignable: false },
      { id: 'floor', name: 'Floor Care', parentId: 'small', assignable: false },
      { id: 'floor-needs', name: 'Needs Identification', parentId: 'floor', assignable: true },
      { id: 'prep', name: 'Food Preparation', parentId: 'small', assignable: false },
      { id: 'blenders', name: 'Blenders', parentId: 'prep', assignable: true },
    ] as Category[];
    const preview = {
      rows: [
        organized('Mystery', ['Needs Identification', 'Floor Care', 'Small Appliances']),
        organized('Mystery', ['Needs Identification', 'Unspecified', 'Home Appliances']),
        organized('Cooler', ['Water Dispensers', 'Home Appliances']),
        // The old report names no category; the detected type is found inside its sub-family.
        { ...conflictRow, description: 'DSP BLENDER 350W', productType: 'Blenders' },
      ],
    } as ProductImportPreview;
    expect(suggestedCategoryMappings(preview, tree)).toEqual({
      'csv:Needs Identification > Floor Care > Small Appliances': 'floor-needs',
      'csv:Needs Identification > Unspecified > Home Appliances': 'home-needs',
      'csv:Water Dispensers > Home Appliances': 'water-leaf',
      'type:Blenders': 'blenders',
    });
  });

  it('prefills the preview suggestions and accepts an excluded or corrected invalid row', () => {
    const rows = [
      { ...conflictRow, suggestedDecision: { action: 'MERGE', targetProductId: 'p', inventoryAction: 'KEEP' } },
      { ...conflictRow, rowNumber: 2, suggestedDecision: null },
    ] as ProductImportPreviewRow[];
    expect(suggestedImportDecisions({ rows } as ProductImportPreview)).toEqual({
      1: { rowNumber: 1, action: 'MERGE', targetProductId: 'p', inventoryAction: 'KEEP' },
    });
    const invalid = { ...conflictRow, status: 'INVALID', quantityFixable: true } as ProductImportPreviewRow;
    expect(invalidRowResolved(invalid)).toBe(false);
    expect(invalidRowResolved(invalid, { rowNumber: 1, action: 'EXCLUDE' })).toBe(true);
    expect(invalidRowResolved(invalid, { rowNumber: 1, action: 'CREATE', quantity: 3 })).toBe(true);
    expect(invalidRowResolved({ ...invalid, quantityFixable: false }, { rowNumber: 1, action: 'CREATE', quantity: 3 })).toBe(false);
  });
});

it('keeps a manual exclusion when another product changes', () => {
  const before = { rows: [conflictRow, { ...conflictRow, rowNumber: 2 }] } as ProductImportPreview;
  const after = { ...before, rows: [conflictRow, { ...conflictRow, rowNumber: 2, model: 'M2' }] };
  const choices = { 1: { rowNumber: 1, action: 'EXCLUDE' as const } };
  expect(retainDecisions(before, after, choices)[1]).toEqual(choices[1]);
});
