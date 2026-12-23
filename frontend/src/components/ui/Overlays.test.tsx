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
import { RowMenu, type RowMenuItem } from './RowMenu';
import { Popover, PopoverContent, PopoverTrigger } from '../shadcn/popover';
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
/** Lets closing animations finish. Each step is its own act, so React can apply what they report. */
const until = async (check: () => boolean) => {
  for (let step = 0; step < 100 && !check(); step += 1) await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(check()).toBe(true);
};
/** A dialog takes focus on its first frame; acting sooner than a person could would race it. */
const settled = () => until(() => !!dialogs()[0]?.contains(document.activeElement));
function Menu({ items }: { items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  return <RowMenu items={items} open={open} onOpenChange={setOpen} label="Row actions" />;
}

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
    await until(() => !document.querySelector('form'));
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

  it('submits only itself when it sits inside another form', async () => {
    const outer = vi.fn((event: React.FormEvent) => event.preventDefault());
    const save = vi.fn().mockResolvedValue(undefined);
    await render(<form onSubmit={outer}><FormDialog isOpen onClose={() => {}} title="Add brand" onSubmit={save}><p>x</p></FormDialog></form>);
    await act(async () => { document.querySelector<HTMLFormElement>('[role="dialog"] form')!.requestSubmit(); });
    expect(save).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('closes an open popover first, leaving Tab to it, and the dialog only on the next Escape', async () => {
    const close = vi.fn();
    await render(
      <Modal isOpen onClose={close} title="History">
        <Popover>
          <PopoverTrigger asChild><button type="button">Filter</button></PopoverTrigger>
          <PopoverContent><button type="button">Paid</button><button type="button">Unpaid</button></PopoverContent>
        </Popover>
      </Modal>,
    );
    await settled();
    await click('Filter');
    button('Unpaid').focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => { button('Unpaid').dispatchEvent(tab); });
    expect(dialogs()[0]!.contains(document.activeElement)).toBe(false);
    await key(document.activeElement!, 'Escape');
    expect(button('Paid')).toBeUndefined();
    expect(close).not.toHaveBeenCalled();
    await key(document.activeElement!, 'Escape');
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes an open row menu first, by Escape or Tab, and the dialog only on the next Escape', async () => {
    const close = vi.fn();
    await render(<Modal isOpen onClose={close} title="History"><Menu items={[{ label: 'View' }]} /></Modal>);
    await settled();
    for (const name of ['Escape', 'Tab']) {
      await click('Row actions');
      await key(document.querySelector('[role="menuitem"]')!, name);
      expect(document.querySelector('[role="menu"]'), name).toBeNull();
      expect(document.activeElement, name).toBe(button('Row actions'));
      expect(close).not.toHaveBeenCalled();
    }
    await key(document.activeElement!, 'Escape');
    expect(close).toHaveBeenCalledOnce();
  });

  it('returns focus to the row menu button after a dialog opened from its menu closes', async () => {
    function Row() {
      const [editing, setEditing] = useState(false);
      return (
        <>
          <Menu items={[{ label: 'Edit', onSelect: () => setEditing(true) }]} />
          <Modal isOpen={editing} onClose={() => setEditing(false)} title="Edit"><p>x</p></Modal>
        </>
      );
    }
    await render(<Row />);
    await click('Row actions');
    await click('Edit');
    await key(document.body, 'Escape');
    expect(document.activeElement).toBe(button('Row actions'));
  });

  it('forgets an old save error when it is opened again', async () => {
    const save = vi.fn().mockRejectedValue(new Error('Name is taken'));
    const dialog = (open: boolean) => <FormDialog isOpen={open} onClose={() => {}} title="Edit" onSubmit={save}><p>x</p></FormDialog>;
    await render(dialog(true));
    await submit();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await render(dialog(false));
    await until(() => !document.querySelector('form'));
    await render(dialog(true));
    expect(document.querySelector('[role="alert"]')).toBeNull();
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
