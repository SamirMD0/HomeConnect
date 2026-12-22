import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CategorySelect } from './CategorySelect';
import type { Category } from './categories';

const rows: Category[] = [
  {
    id: 'c',
    name: 'Cookers',
    parentId: 'b',
    isActive: true,
    assignable: true,
    path: 'Home Appliances → Kitchen → Cookers',
    productCount: 2,
    childCount: 0,
    level: 3,
  },
  {
    id: 'a',
    name: 'Home Appliances',
    parentId: null,
    isActive: true,
    assignable: false,
    path: 'Home Appliances',
    productCount: 0,
    childCount: 1,
    level: 1,
  },
  {
    id: 'b',
    name: 'Kitchen',
    parentId: 'a',
    isActive: true,
    assignable: false,
    path: 'Home Appliances → Kitchen',
    productCount: 0,
    childCount: 1,
    level: 2,
  },
  {
    id: 'd',
    name: 'TV',
    parentId: null,
    isActive: false,
    assignable: false,
    path: 'Electronics → TV',
    productCount: 1,
    childCount: 0,
    level: 2,
  },
];
describe('category picker button', () => {
  const render = (props: Partial<React.ComponentProps<typeof CategorySelect>>) =>
    renderToStaticMarkup(<CategorySelect categories={rows} value="" onChange={() => {}} {...props} />);
  it('shows the chosen path with an English label and keeps the panel closed', () => {
    const html = render({ value: 'c' });
    expect(html).toContain('Category');
    expect(html).toContain('Home Appliances → Kitchen → Cookers');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toMatch(/[\u0600-\u06ff]/);
  });
  it('names the empty states for assigning and filtering', () => {
    expect(render({})).toContain('No category');
    expect(render({ filter: true })).toContain('All categories');
    expect(render({ filter: true })).toContain('Filter by category');
    expect(render({ filter: true, value: 'uncategorized' })).toContain('No category');
    expect(render({ emptyLabel: 'Choose a category' })).toContain('Choose a category');
  });
  it('keeps an assignment that is no longer in the list readable', () => {
    expect(render({ categories: [], value: 'existing' })).toContain('Current category (unavailable)');
    expect(render({ value: 'd' })).toContain('Electronics → TV (inactive)');
  });
  it('shows a loading state and can be disabled', () => {
    const html = render({ loading: true, disabled: true });
    expect(html).toContain('Loading categories…');
    expect(html).toContain('disabled=""');
  });
});
