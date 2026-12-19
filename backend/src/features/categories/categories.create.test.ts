import { expect, it, vi } from 'vitest';
import { CategoriesService } from './categories.service';
import type { CategoryNode } from './category-hierarchy';

const rows: CategoryNode[] = [];
vi.mock('./categories.repository', () => ({ CategoriesRepository: {
  list: async () => rows,
  create: async (row: CategoryNode) => { rows.push(row); return row; },
} }));
vi.mock('../financial/infrastructure/transaction', () => ({ runFinancialTransaction: (work: () => unknown) => work() }));

it('creates a family, sub-family and category and refuses a fourth level', async () => {
  const add = (name: string, parentId: string | null) => CategoriesService.create({ name, parentId }, { role: 'ADMIN' });
  const family = await add('Home', null);
  const group = await add('Kitchen', family.id);
  const leaf = await add('Cookers', group.id);
  expect(rows.map(row => row.parentId)).toEqual([null, family.id, group.id]);
  await expect(add('Gas', leaf.id)).rejects.toThrow(/three/i);
  expect(rows).toHaveLength(3);
});
