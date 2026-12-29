// @vitest-environment jsdom
/** RESTRICTIONS.md: a note is optional, and an override is only ever a box the admin ticks. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { approve, reject, reverse } = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), reverse: vi.fn() }));
vi.mock('./api/sales-orders.api', () => ({ salesReturnsApi: { approve, reject, reverse } }));
vi.mock('../branches/scope/branch-ui', () => ({ RecordBranchLine: () => null, useRecordBranch: () => undefined }));
vi.mock('../treasury/DestinationField', () => ({ DestinationField: () => null }));

import { act } from 'react';
import { click, findButton, mount, settle } from '../customers/test-dom';
import { ApproveReturnDialog, RejectReturnDialog, ReverseReturnDialog } from './components/ReturnActionDialogs';
import type { SalesReturnRequest } from './types/sales-orders.types';

const request = { id: 'r1', branchId: 'b1', orderNumber: 'SO-1', customer: null, totalIncVat: '10.00', currency: 'USD', refundMethod: 'NONE', approvalReasons: ['WINDOW_EXPIRED'], lines: [], status: 'PENDING' } as unknown as SalesReturnRequest;
const box = (label: string) => [...document.querySelectorAll('label')].find((item) => item.textContent!.includes(label))!.querySelector('input')!;
const tick = (label: string) => act(async () => box(label).click());
let view: ReturnType<typeof mount>;

beforeEach(() => { view = mount(); for (const action of [approve, reject, reverse]) action.mockReset().mockResolvedValue({}); });
afterEach(() => view.unmount());

describe('returns without a typed reason', () => {
  it('posts a late return only once the admin ticks the box, with nothing typed', async () => {
    await view.render(<ApproveReturnDialog request={request} onClose={() => undefined} />);
    expect(box('allow it anyway').checked).toBe(false);
    expect((findButton('Approve and post') as HTMLButtonElement).disabled).toBe(true);
    await tick('allow it anyway');
    await click('Approve and post');
    await settle();
    expect(approve).toHaveBeenCalledWith('r1', { overrideReturnWindow: true });
  });

  it('approves a return inside the window straight away, with no override', async () => {
    await view.render(<ApproveReturnDialog request={{ ...request, approvalReasons: [] }} onClose={() => undefined} />);
    await click('Approve and post');
    await settle();
    expect(approve).toHaveBeenCalledWith('r1', {});
  });

  it('rejects with nothing typed', async () => {
    await view.render(<RejectReturnDialog request={request} onClose={() => undefined} />);
    expect(document.body.textContent).toContain('Note (optional)');
    await click('Reject');
    await settle();
    expect(reject).toHaveBeenCalledWith('r1', {});
  });

  it('reverses with nothing typed, still asking whether the cash came back', async () => {
    await view.render(<ReverseReturnDialog salesReturn={{ id: 's1', returnNumber: 'RET-1', refundMethod: 'CASH_OUT', totalIncVat: '10.00', currency: 'USD' }} onClose={() => undefined} />);
    expect((findButton('Reverse return') as HTMLButtonElement).disabled).toBe(true);
    await tick('No / ');
    await click('Reverse return');
    await settle();
    expect(reverse).toHaveBeenCalledWith('s1', { cashRefundRecovered: false });
  });
});
