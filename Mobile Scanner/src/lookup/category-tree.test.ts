import { describe, expect, it } from 'vitest';
import { buildCategoryTree, categoryLabel, searchCategories } from '@shared/category-tree';

const rows = [
  { id: 'tv', name: 'TV', parentId: null, isActive: true },
  { id: 'led', name: 'LED', parentId: 'tv', isActive: true },
  { id: 'oled', name: 'OLED 4K', parentId: 'led', isActive: true },
  { id: 'old', name: 'CRT', parentId: 'tv', isActive: true },
  { id: 'fan', name: 'Fans', parentId: null, isActive: true },
  { id: 'gone', name: 'Archived', parentId: null, isActive: false },
];

describe('category tree', () => {
  it('rolls product counts up to parents and hides categories with no active products', () => {
    const tree = buildCategoryTree(rows, { counts: { oled: 3, led: 1, fan: 0 }, hideEmpty: true });
    // Families always stay, with counts (even 0); empty categories below a family with products go.
    expect(tree.roots.map((node) => [node.name, node.count])).toEqual([['Fans', 0], ['TV', 4]]);
    expect(tree.byId.get('led')!.children.map((node) => node.id)).toEqual(['oled']);
    expect(tree.byId.get('led')!.count).toBe(4);
    expect(tree.byId.has('old') || tree.byId.has('gone')).toBe(false);
    expect(tree.byId.get('oled')!.level).toBe(3);
    expect(categoryLabel(tree, 'oled')).toBe('TV → LED → OLED 4K');
    expect(searchCategories(tree, 'oled').map((node) => node.parentPath)).toEqual(['TV → LED']);
  });
  it('keeps every active family and its children when no product has a category yet', () => {
    const tree = buildCategoryTree(rows, { counts: {}, hideEmpty: true, uncategorized: 5 });
    expect(tree.roots.map((node) => [node.name, node.count])).toEqual([['Fans', 0], ['TV', 0]]);
    expect(tree.byId.has('oled')).toBe(true);
    expect(tree.uncategorized).toBe(5);
  });
  it('shows everything without counts, and falls back to path when parentId is absent', () => {
    const tree = buildCategoryTree(rows.map(({ parentId: _parentId, ...row }, index) => ({ ...row, path: ['TV', 'TV → LED', 'TV → LED → OLED 4K', 'TV → CRT', 'Fans', 'Archived'][index]! })));
    expect(tree.counted).toBe(false);
    expect(tree.roots.map((node) => node.id)).toEqual(['fan', 'tv']);
    expect(tree.byId.get('oled')!.parentPath).toBe('TV → LED');
  });
  it('survives a cycle and a missing parent', () => {
    const tree = buildCategoryTree([
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'missing' },
    ]);
    expect([...tree.byId.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(tree.roots.length).toBeGreaterThan(0);
  });
});
