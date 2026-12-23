// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatCard } from '../../features/dashboard/components/StatCard';
import { DashboardPanel, PanelState, type PanelStatus } from './DashboardPanel';
import { ActivityList, DetailHeader, FactGroup } from './Detail';
import { Accordion, Progress, Tabs } from './Disclosure';
import { FormDialog } from './FormDialog';
import { FormField } from './FormField';
import { CopyButton, ReorderList } from './Interactions';
import { Modal } from './Modal';
import { Alert, Avatar, Breadcrumbs, ButtonGroup } from './Samples';

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const render = (node: React.ReactNode) => act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>));
const button = (label: string) => Array.from(document.querySelectorAll('button')).find(
  (el) => el.getAttribute('aria-label') === label || el.textContent?.trim() === label)!;
const click = async (label: string) => { expect(button(label), label).toBeDefined(); await act(async () => button(label).click()); };
const key = (target: Element, name: string, more: KeyboardEventInit = {}) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...more })); });
const dialogs = () => document.querySelectorAll('[role="dialog"]');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Editor({ save }: { save: (name: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('Old name');
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Edit</button>
      <FormDialog isOpen={open} onClose={() => setOpen(false)} title="Edit brand" onSubmit={() => save(name)}>
        <FormField label="Name" required>{(field) => <input {...field} value={name} onChange={(event) => setName(event.target.value)} />}</FormField>
      </FormDialog>
    </>
  );
}

const submit = () => act(async () => { document.querySelector('form')!.requestSubmit(); });

describe('dialogs', () => {
  it('returns focus to the opener after Cancel and after Escape', async () => {
    await render(<Editor save={vi.fn()} />);
    for (const close of [() => click('Cancel'), () => key(document.body, 'Escape')]) {
      button('Edit').focus();
      await click('Edit');
      await close();
      expect(document.activeElement).toBe(button('Edit'));
    }
  });

  it('keeps what was typed and shows the reason when saving fails, then saves on retry', async () => {
    const save = vi.fn().mockRejectedValueOnce({ response: { data: { error: { message: 'Name is taken' } } } }).mockResolvedValue(undefined);
    await render(<Editor save={save} />);
    await click('Edit');
    await submit();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Name is taken');
    expect((document.querySelector('[role="dialog"] input') as HTMLInputElement).value).toBe('Old name');
    await submit();
    expect(save).toHaveBeenCalledTimes(2);
    // The closing animation keeps the form for a moment.
    await act(() => vi.waitFor(() => expect(document.querySelector('form')).toBeNull()));
  });

  it('saves once however often it is submitted, and cannot be closed while saving', async () => {
    let finish!: () => void;
    const save = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    await render(<Editor save={save} />);
    await click('Edit');
    await submit();
    await submit();
    await key(document.body, 'Escape');
    expect(save).toHaveBeenCalledOnce();
    expect(button('Save').disabled).toBe(true);
    expect(document.querySelector('form')).not.toBeNull();
    await act(async () => finish());
  });

  it('closes only the top dialog on Escape when two are stacked', async () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const Stack = ({ second }: { second: boolean }) => (
      <>
        <Modal isOpen onClose={outer} title="Outer"><p>one</p></Modal>
        <Modal isOpen={second} onClose={inner} title="Inner" placement="end"><p>two</p></Modal>
      </>
    );
    await render(<Stack second={false} />);
    await render(<Stack second />);
    expect(dialogs()).toHaveLength(2);
    await key(document.body, 'Escape');
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('disclosure, tabs and ordering', () => {
  it('opens and closes accordion sections and reports progress', async () => {
    await render(<><Accordion items={[{ id: 'a', title: 'Payments', content: 'Paid twice' }]} /><Progress label="Imported" value={30} max={60} /></>);
    expect(host.textContent).not.toContain('Paid twice');
    await click('Payments');
    expect(button('Payments').getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Paid twice');
    expect(host.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('30');
    expect(host.textContent).toContain('50%');
  });

  it('moves between tabs with arrow keys, mirrored in right to left', async () => {
    const tabs = [{ id: 'a', label: 'One', content: 'first' }, { id: 'b', label: 'Two', content: 'second' }];
    await render(<div dir="rtl"><Tabs label="Record" tabs={tabs} /></div>);
    await key(button('One'), 'ArrowLeft');
    expect(document.activeElement).toBe(button('Two'));
    expect(host.querySelector('[role="tabpanel"]')!.textContent).toBe('second');
  });

  it('reorders by keyboard as well as by dragging', async () => {
    const onChange = vi.fn();
    await render(<ReorderList label="Columns" items={[{ id: 'a', label: 'Code' }, { id: 'b', label: 'Name' }]} onChange={onChange} />);
    await key(host.querySelectorAll('li')[1]!, 'ArrowUp', { altKey: true });
    expect(onChange).toHaveBeenLastCalledWith(['b', 'a']);
    await click('Move Code down');
    expect(onChange).toHaveBeenLastCalledWith(['b', 'a']);
  });

  it('copies a value and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render(<CopyButton value="SO-1" label="Copy order number" />);
    await click('Copy order number');
    expect(writeText).toHaveBeenCalledWith('SO-1');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Copied');
  });
});

describe('dashboard panels', () => {
  it.each<[PanelStatus, string]>([
    ['loading', 'Loading'], ['error', 'Could not load'], ['forbidden', 'do not have permission'],
    ['unavailable', 'Not available'], ['empty', 'Nothing recorded yet'], ['no-match', 'No matches'],
  ])('says which of the states it is: %s', async (status, text) => {
    const retry = vi.fn();
    await render(<PanelState status={status} onRetry={retry} />);
    expect(host.textContent).toContain(text);
    expect(!!button('Retry')).toBe(status === 'error');
  });

  it('shows zero as a value and a missing figure as not available', async () => {
    await render(<><StatCard title="Sales" value={0} icon={null} /><StatCard title="Debt" value={null} icon={null} /></>);
    const [zero, missing] = Array.from(host.querySelectorAll('h3'), (el) => el.textContent);
    expect(zero).toBe('0');
    expect(missing).toBe('Not available');
  });

  it('names the period and unit, lists the values and links View All to the filtered list', async () => {
    await render(
      <DashboardPanel title="Sales by day" period="1–7 Dec 2026" unit="USD" comparison="vs 24–30 Nov" viewAllTo="/sales-orders?from=2026-12-01"
        values={[{ label: 'Mon', value: '$10' }]}><div>chart</div></DashboardPanel>,
    );
    expect(host.textContent).toContain('1–7 Dec 2026 · USD · vs 24–30 Nov');
    expect(host.querySelector('a')!.getAttribute('href')).toBe('/sales-orders?from=2026-12-01');
    expect(host.querySelector('table')!.textContent).toContain('Mon$10');
  });
});

describe('detail page and samples', () => {
  it('keeps the list filters on the way back and groups the facts', async () => {
    await render(
      <>
        <DetailHeader backTo="/sales-orders?status=OPEN" backLabel="Sales Orders" title="SO-1" status={<span>Open</span>} print />
        <FactGroup title="Customer" facts={[{ label: 'Name', value: 'Sam' }, { label: 'Phone', value: null }]} />
        <ActivityList items={[{ id: '1', title: 'Created', date: '2025-09-11' }]} />
      </>,
    );
    expect(host.querySelector('a')!.getAttribute('href')).toBe('/sales-orders?status=OPEN');
    expect(Array.from(host.querySelectorAll('dd'), (el) => el.textContent)).toEqual(['Sam', '—']);
    expect(host.textContent).toContain('11 Sep 2025');
    expect(button('Print')).toBeDefined();
  });

  it('gives alerts, avatars, breadcrumbs and grouped actions accessible names', async () => {
    await render(
      <>
        <Alert tone="danger" title="Payment failed">Try again</Alert>
        <Avatar name="Rania Haddad" />
        <Breadcrumbs items={[{ label: 'Sales', to: '/sales-orders' }, { label: 'SO-1' }]} />
        <ButtonGroup label="View"><button type="button">List</button></ButtonGroup>
      </>,
    );
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Payment failed');
    expect(host.querySelector('[role="img"][aria-label="Rania Haddad"]')!.textContent).toBe('RH');
    expect(host.querySelector('nav[aria-label="Breadcrumb"] [aria-current="page"]')!.textContent).toBe('SO-1');
    expect(host.querySelector('[role="group"][aria-label="View"]')).not.toBeNull();
  });
});
