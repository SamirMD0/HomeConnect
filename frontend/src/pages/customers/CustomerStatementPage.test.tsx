// @vitest-environment jsdom
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, findButton, mount, type } from '../../features/customers/test-dom';
import { CustomerStatementPage } from './CustomerStatementPage';

const { useStatement } = vi.hoisted(() => ({ useStatement: vi.fn() }));
vi.mock('../../features/documents/hooks/useCustomerStatement', () => ({ useCustomerStatement: useStatement }));
vi.mock('../../features/documents/hooks/useBusinessSettings', () => ({ useBusinessSettings: () => ({ data: {}, isLoading: false, isError: false }) }));
vi.mock('../../features/documents/components/CustomerStatementDocument', () => ({ CustomerStatementDocument: () => <article>Rows</article> }));

let screen: ReturnType<typeof mount>;
function Jump() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Browser back</button>;
}
const open = (url: string) => screen.render(
  <MemoryRouter initialEntries={[url]}>
    <Jump />
    <Routes><Route path="/customers/:id/statement" element={<CustomerStatementPage />} /></Routes>
  </MemoryRouter>,
);
const dates = () => Array.from(screen.host.querySelectorAll<HTMLInputElement>('input[type="date"]'));

beforeEach(() => {
  useStatement.mockReset().mockReturnValue({ isLoading: false, isError: false, data: { customer: { id: 'x', name: 'علي حسن' } } });
  screen = mount();
});
afterEach(() => {
  screen.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('customer statement page', () => {
  it('reads the range from the link and applies a new one', async () => {
    await open('/customers/x/statement?from=2026-02-01&to=2026-02-28');
    expect(useStatement).toHaveBeenLastCalledWith('x', '2026-02-01', '2026-02-28');

    await type(dates()[1], '2026-03-31');
    await click('Apply / تطبيق');
    expect(useStatement).toHaveBeenLastCalledWith('x', '2026-02-01', '2026-03-31');

    await click('Browser back');
    expect(dates()[1].value).toBe('2026-02-28');
  });

  it('defaults to the shop’s day just after midnight in Lebanon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T22:30:00Z'));
    await open('/customers/x/statement');
    expect(useStatement).toHaveBeenLastCalledWith('x', '2027-01-01', '2027-01-01');
  });

  it('links back to the customer and offers print and PDF', async () => {
    window.print = vi.fn();
    await open('/customers/x/statement');

    expect(screen.host.querySelector('a[href="/customers/x"]')).toBeTruthy();
    expect(screen.host.textContent).toContain('علي حسن');
    expect(findButton('Export PDF / تصدير PDF')).toBeDefined();
    await click('Print / طباعة');
    expect(window.print).toHaveBeenCalled();
  });
});
