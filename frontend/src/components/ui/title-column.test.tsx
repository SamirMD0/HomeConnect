// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Table, type Column } from './Table';
import { titleColumn } from './title-column';

interface Row { id: string; name: string; model: string; quantity: number }
const LONG = 'Kozano built-in electric oven 90 cm with turbo fan and rotisserie, stainless steel';
const rows: Row[] = [
  { id: 'short', name: 'Kettle', model: 'K1', quantity: 3 },
  { id: 'long', name: LONG, model: 'OV-90', quantity: 7 },
];
const columns: Column<Row>[] = [
  { header: 'Code', accessor: 'id' },
  titleColumn<Row>({ header: 'Product', text: (row) => row.name, name: (row) => <strong>{row.name}</strong>, note: (row) => <span>{row.model}</span> }),
  { header: 'Qty', accessor: 'quantity', align: 'end' },
];

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const lines = () => Array.from(host.querySelectorAll('tbody tr')).map((line) => Array.from(line.children).map((cell) => cell.textContent));

describe('titleColumn', () => {
  it('puts a long name on its own full-width line with the figures under it, and leaves a short one alone', () => {
    act(() => root.render(<Table data={rows} columns={columns} keyExtractor={(row) => row.id} rowActions={() => []} />));
    const all = lines();
    expect(all).toHaveLength(3);
    expect(all[0].slice(0, 3)).toEqual(['short', 'KettleK1', '3']);
    expect(all[1]).toEqual([LONG]);
    expect(all[2].slice(0, 3)).toEqual(['long', 'OV-90', '7']);
    expect(host.querySelector('td[colspan]')!.getAttribute('colspan')).toBe('4');
    expect(host.querySelectorAll('button[aria-haspopup]').length).toBe(2);
  });

  it('opens from either line, once, and is one stop for the keyboard', () => {
    const open = vi.fn();
    act(() => root.render(<Table data={[rows[1]]} columns={columns} keyExtractor={(row) => row.id} onRowClick={open} />));
    const [name, figures] = Array.from(host.querySelectorAll<HTMLElement>('tbody tr'));
    act(() => name.click());
    act(() => figures.click());
    expect(open.mock.calls).toEqual([[rows[1]], [rows[1]]]);
    expect(host.querySelectorAll('tbody tr[tabindex="0"]')).toHaveLength(1);
    act(() => { name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(open).toHaveBeenCalledTimes(3);
  });

  it('keeps an ordinary row when the name column is switched off', () => {
    act(() => root.render(<Table data={[rows[1]]} columns={columns} hiddenColumns={['Product']} keyExtractor={(row) => row.id} />));
    expect(lines()).toEqual([['long', '7']]);
  });
});
