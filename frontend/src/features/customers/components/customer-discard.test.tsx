// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../test-dom';
import { CustomerCsvImportDialog } from './CustomerCsvImportDialog';
import { CustomerMergeDialog } from './CustomerMergeDialog';
import type { CustomerImportPreview } from '../api/customer-import.api';

const { apiMock } = vi.hoisted(() => ({ apiMock: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../../services/api', () => ({ api: apiMock }));

const candidate = (id: string, branchName: string, amount: string) => ({
  id, name: 'علي حسن', phone: '70123456', branchId: branchName, branchName,
  balances: [{ currency: 'USD', amount }], cancellable: [],
  counts: { payments: id === 'keep' ? 3 : 0, sales_orders: 0, debts: 1 },
});
let screen: ReturnType<typeof mount>;
const onClose = vi.fn();

beforeEach(() => {
  onClose.mockReset();
  apiMock.get.mockReset().mockResolvedValue({ data: { data: { customerId: 'keep', customers: [candidate('keep', 'Saida', '10'), candidate('other', 'Tyre', '20')] } } });
  apiMock.post.mockReset().mockResolvedValue({ data: { data: { customerId: 'keep', cancelledDebts: 0, id: 'draft' } } });
  screen = mount();
});
afterEach(() => {
  screen.unmount();
  vi.unstubAllGlobals();
});

describe('closing the merge dialog', () => {
  const open = async () => {
    await screen.render(<CustomerMergeDialog customerId="keep" onClose={onClose} />);
    await waitFor(() => expect(dialog('Customers with the same name')!.textContent).toContain('Keep this record'));
  };
  const keepOnly = () => act(async () => document.querySelectorAll<HTMLInputElement>('input[name="merge-balance"]')[1].click());

  it('closes at once when nothing was chosen', async () => {
    await open();
    await press('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('asks before losing a choice', async () => {
    await open();
    await keepOnly();
    await press('Escape');
    expect(onClose).not.toHaveBeenCalled();
    await click('Cancel', dialog('Discard your merge choices?')!);
    await click('Cancel', dialog('Customers with the same name')!);
    await click('Confirm', dialog('Discard your merge choices?')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still merges with the chosen record and balance', async () => {
    await open();
    await keepOnly();
    await click('Merge customers');
    await click('Confirm', dialog('Merge these customers?')!);
    expect(apiMock.post).toHaveBeenCalledWith('/customers/merges/keep', { mergeCustomerId: 'other', balance: 'KEEP_ONLY' });
  });
});

describe('closing the import dialog', () => {
  const open = () => screen.render(<CustomerCsvImportDialog open onClose={onClose} />, branchScope('b1'));
  const chooseFile = async () => {
    await click('Continue');
    const input = dialog('Import customers from CSV')!.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [Object.assign(new File(['name\nAli'], 'made-up.csv'), { text: async () => 'name\nAli' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  };

  it('closes at once before a file is chosen', async () => {
    await open();
    await press('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('asks before losing a review', async () => {
    await open();
    await chooseFile();
    await press('Escape');
    expect(onClose).not.toHaveBeenCalled();
    await press('Escape');
    expect(dialog('Stop this import?')).toBeUndefined();
    await click('Close dialog');
    await click('Confirm', dialog('Stop this import?')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  const nothing = {
    created: 0, updated: 0, skipped: 0, moved: 0, openingDebts: 0, openingDebtTotalUsd: '0.00',
    balanceIncreases: 0, balanceIncreaseTotalUsd: '0.00', balancePayments: 0, balancePaymentTotalUsd: '0.00',
  };
  const draft: CustomerImportPreview = {
    id: 'draft', branchId: 'b1', branch: { id: 'b1', name: 'Saida' }, fileName: 'made-up.csv', status: 'DRAFT',
    headers: ['Name', 'Phone'], columnMapping: { name: 0, phone: 1 }, branches: [{ id: 'b1', code: 'SAIDA', name: 'Saida' }],
    previousCommittedImport: null, summary: { total: 0, ready: 0, conflicts: 0, invalid: 0 }, planned: nothing, rows: [], result: null,
  };
  it.each([
    ['the connection drops', new Error('Network Error'), 'Close without an answer?', 'may have gone through'],
    ['the server refuses it', Object.assign(new Error('409'), { response: { status: 409, data: { error: { message: 'Balances changed' } } } }), 'Stop this import?', 'Nothing has been imported'],
  ])('says what is known about the import when %s during the final step', async (_case, failure, title, words) => {
    apiMock.post.mockImplementation((url: string) => url.endsWith('/commit') ? Promise.reject(failure) : Promise.resolve({ data: { data: draft } }));
    apiMock.patch.mockResolvedValue({ data: { data: draft } });
    await open();
    await chooseFile();
    for (let step = 1; step < 5; step += 1) {
      await waitFor(() => expect(findButton('Continue')!.hasAttribute('disabled')).toBe(false));
      await click('Continue');
      await settle(10);
    }
    await click('Commit import');
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    await click('Close dialog');
    expect(dialog(title)!.textContent).toContain(words);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the dialog’s own branch choice out of the question', async () => {
    await open();
    await type(dialog('Import customers from CSV')!.querySelector('select'), 'b2');
    await press('Escape');
    expect(onClose).toHaveBeenCalled();
  });
});
