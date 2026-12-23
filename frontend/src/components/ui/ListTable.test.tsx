// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeader } from './PageHeader';
import { Pagination } from './Pagination';
import { Table } from './Table';
import { TablePanel, TableToolbar } from './TableToolbar';
import { formatDisplayDate } from './format';
import { fetchAllRows, sortRows, toCsv } from './list-export';
import { useListQuery, type ListQueryState } from './useListQuery';

interface Row { id: string; name: string; group: string }
const ALL: Row[] = Array.from({ length: 21 }, (_, index) => ({
  id: `id-${String(index + 1).padStart(2, '0')}`,
  name: `Row ${String(index + 1).padStart(2, '0')}`,
  group: index < 2 ? 'small' : 'big',
}));

/** Stands in for a server list: one query gives both the page and its total. */
function serve(query: ListQueryState, page = query.page, pageSize = query.pageSize) {
  const matched = sortRows(
    ALL.filter((row) => !query.filters.group || row.group === query.filters.group),
    (a, b) => a.name.localeCompare(b.name), (row) => row.id, query.direction,
  );
  return {
    items: matched.slice((page - 1) * pageSize, page * pageSize),
    totalItems: matched.length,
    totalPages: Math.max(1, Math.ceil(matched.length / pageSize)),
  };
}

let exported: Row[] = [];
function Register({ userId = 'u1', branchId = 'b1', loading = false }: { userId?: string; branchId?: string; loading?: boolean }) {
  const list = useListQuery({ listKey: 'rows', userId, scope: { branchId }, defaults: { sort: 'name' } });
  const result = serve(list.query);
  list.clampPage(loading ? undefined : result.totalPages);
  return (
    <TablePanel
      toolbar={<TableToolbar
        search={{ value: list.query.search, onChange: (search) => list.update({ search }) }}
        filter={{ active: list.query.filters.group ? 1 : 0, content: <button type="button" onClick={() => list.update({ filters: { group: 'small' } })}>Small only</button> }}
        sort={{ value: list.query.direction, options: [{ value: 'asc', label: 'Oldest first' }, { value: 'desc', label: 'Newest first' }], onChange: (direction) => list.update({ direction: direction as 'asc' | 'desc' }) }}
      />}
      footer={<Pagination currentPage={list.query.page} totalPages={result.totalPages} onPageChange={list.setPage}
        pageSize={list.query.pageSize} onPageSizeChange={(pageSize) => list.update({ pageSize })} />}
    >
      <p data-total>{result.totalItems}</p>
      <Table framed={false} data={result.items} keyExtractor={(row) => row.id} columns={[{ header: 'Name', accessor: 'name' }]} />
      <button type="button" onClick={() => void fetchAllRows((page, size) => Promise.resolve(serve(list.query, page, size)), 10).then((rows) => { exported = rows; })}>Export all</button>
    </TablePanel>
  );
}

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const render = (node: React.ReactNode) => act(() => root.render(<MemoryRouter>{node}</MemoryRouter>));
const button = (label: string) => Array.from(document.querySelectorAll('button')).find(
  (el) => el.getAttribute('aria-label') === label || el.textContent?.trim() === label)!;
const click = async (label: string) => { expect(button(label), label).toBeDefined(); await act(async () => button(label).click()); };
const rows = () => Array.from(host.querySelectorAll('tbody tr'), (tr) => tr.textContent);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('list query, table and pagination', () => {
  it('shows ten rows, leaves one on the last page of 21 and exports all 21 in the selected order', async () => {
    await render(<Register />);
    expect(rows()).toHaveLength(10);
    await click('Page 3');
    expect(rows()).toEqual(['Row 21']);
    await click('Export all');
    expect(exported).toHaveLength(21);
    await click('Sort By');
    await click('Newest first');
    await click('Export all');
    expect(exported[0]!.name).toBe('Row 21');
    expect(exported.at(-1)!.name).toBe('Row 01');
  });

  it('returns to page one when a filter narrows the results', async () => {
    await render(<Register />);
    await click('Page 3');
    await click('Filter');
    await click('Small only');
    expect(rows()).toEqual(['Row 01', 'Row 02']);
    expect(host.querySelector('[data-total]')!.textContent).toBe('2');
    expect(host.querySelector('[aria-current="page"]')!.textContent).toBe('1');
  });

  it('keeps its place for the same user after leaving, and never shares it with another user', async () => {
    await render(<Register />);
    await click('Page 2');
    await render(<p>detail</p>);
    await render(<Register />);
    expect(rows()[0]).toBe('Row 11');
    await render(<p>detail</p>);
    await render(<Register userId="u2" />);
    expect(rows()[0]).toBe('Row 01');
  });

  it('returns to page one when the branch changes', async () => {
    await render(<Register />);
    await click('Page 2');
    await render(<Register branchId="b2" />);
    expect(rows()[0]).toBe('Row 01');
  });

  it('goes to the last page when the saved one no longer exists, but only once the total is known', async () => {
    const saved = () => JSON.parse(sessionStorage.getItem('homeconnect.list.u1.rows')!).query.page;
    sessionStorage.setItem('homeconnect.list.u1.rows', JSON.stringify({ scope: JSON.stringify({ branchId: 'b1' }), query: { page: 5 } }));
    await render(<Register loading />);
    expect(saved()).toBe(5);
    await render(<Register />);
    expect(rows()).toEqual(['Row 21']);
    expect(saved()).toBe(3);
  });

  it('breaks sort ties by id so pages never overlap', () => {
    const tied = [{ id: 'b', v: 1 }, { id: 'a', v: 1 }];
    expect(sortRows(tied, (x, y) => x.v - y.v, (row) => row.id, 'asc').map((row) => row.id)).toEqual(['a', 'b']);
    expect(sortRows(tied, (x, y) => x.v - y.v, (row) => row.id, 'desc').map((row) => row.id)).toEqual(['a', 'b']);
  });
});

describe('export', () => {
  it('states currency and period and neutralises spreadsheet formulas', () => {
    const csv = toCsv([{ header: 'Name', value: (row: { name: string }) => row.name }, { header: 'Amount', value: () => '-5.00' }],
      [{ name: '=SUM(A1)' }, { name: 'Smith, "J"' }], { currency: 'USD', period: '2026-12' });
    expect(csv).toBe('\uFEFFCurrency,USD\r\nPeriod,2026-12\r\nName,Amount\r\n\'=SUM(A1),-5.00\r\n"Smith, ""J""",-5.00\r\n');
  });
});

describe('export of codes', () => {
  it('keeps phone numbers and leading zeros as text, and amounts as numbers', () => {
    const csv = toCsv(
      [{ header: 'Phone', text: true, value: () => '+96170123456' }, { header: 'Code', text: true, value: () => '00120' },
        { header: 'Note', text: true, value: () => '=1+"x"' }, { header: 'Amount', value: () => '-5.00' }, { header: 'Empty', text: true, value: () => null }],
      [{}],
    );
    const written = (text: string) => `"=""${text}"""`;
    expect(csv.split('\r\n')[1]).toBe([written('+96170123456'), written('00120'), written('=1+""""x""""'), '-5.00', ''].join(','));
  });
});

describe('table display', () => {
  it('works right to left: logical alignment, mirrored arrows, isolated codes and Arabic dates', async () => {
    await render(
      <div dir="rtl">
        <Table data={[{ id: '1' }]} keyExtractor={(row) => row.id}
          columns={[{ header: 'Code', accessor: () => 'SO-1', code: true }, { header: 'Amount', accessor: () => '$5', align: 'end' }]}
          rowActions={() => [{ label: 'Open', onSelect: () => {} }]} />
        <Pagination currentPage={1} totalPages={3} onPageChange={() => {}} />
      </div>,
    );
    expect(host.querySelector('table')!.className).toContain('text-start');
    expect(host.querySelector('table')!.outerHTML).not.toMatch(/text-left|text-right/);
    expect(host.querySelector('bdi[dir="ltr"]')!.textContent).toBe('SO-1');
    expect(host.querySelectorAll('th')[1]!.className).toContain('text-end');
    expect(button('Next').querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(formatDisplayDate('2025-09-11')).toBe('11 Sep 2025');
    expect(formatDisplayDate('2025-09-11', 'ar')).toMatch(/أيلول/);
    expect(formatDisplayDate(null)).toBe('—');
  });

  it('hides chosen columns and opens row actions without also opening the row', async () => {
    const onRowClick = vi.fn();
    const onView = vi.fn();
    await render(<Table data={[{ id: '1', a: 'keep', b: 'gone' }]} keyExtractor={(row) => row.id} onRowClick={onRowClick}
      hiddenColumns={['B']} columns={[{ header: 'A', accessor: 'a' }, { header: 'B', accessor: 'b' }]}
      rowActions={() => [{ label: 'View', onSelect: onView }]} />);
    expect(host.textContent).toContain('keep');
    expect(host.textContent).not.toContain('gone');
    await click('Actions');
    await click('View');
    expect(onView).toHaveBeenCalledOnce();
    expect(onRowClick).not.toHaveBeenCalled();
    await act(async () => { host.querySelector('tbody tr')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onRowClick).toHaveBeenCalledOnce();
  });

  it('puts Print, Export and Add New beside the heading', async () => {
    const print = vi.fn();
    const csv = vi.fn();
    vi.stubGlobal('print', print);
    await render(<PageHeader title="Sales Orders" print exports={[{ label: 'CSV', onSelect: csv }]} addNew={{ to: '/sales-orders/new' }} />);
    await click('Print');
    expect(print).toHaveBeenCalledOnce();
    await click('Export');
    await click('CSV');
    expect(csv).toHaveBeenCalledOnce();
    expect(host.querySelector('a[href="/sales-orders/new"]')!.textContent).toContain('Add New');
  });

  it('offers only search on a small master list', async () => {
    await render(<TableToolbar search={{ value: '', onChange: () => {} }} />);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(host.querySelector('input[type="search"]')).not.toBeNull();
  });
});
