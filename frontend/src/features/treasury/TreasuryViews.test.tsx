import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { BoxCards } from './TreasuryViews';
import { State } from './TreasuryUI';
import type { CashBox } from './types';
const box = {
  id: 'b',
  name: 'My cash',
  kind: 'CUSTODY',
  currency: 'USD',
  branchId: 'branch',
  ownerUserId: 'employee',
  isActive: true,
  allowNegative: false,
  openedAt: null,
  closedThrough: null,
  version: 2,
  balance: '100.00',
  reservedAmount: '100.00',
  spendableBalance: '0.00',
  notCountedYet: true,
  branch: { id: 'branch', name: 'Test branch', code: 'T' },
  ownerUser: { fullName: 'Test employee' },
  keepers: [],
} satisfies CashBox;
const render = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
describe('treasury scoped controls and states', () => {
  it('shows custody, reservation and owner actions without admin controls', () => {
    const html = render(
      <BoxCards
        boxes={[box]}
        admin={false}
        userId="employee"
        canWrite
        onAction={() => {}}
        onStatement={() => {}}
      />
    );
    expect(html).toContain('100.00 USD');
    expect(html).toContain('0.00 USD');
    expect(html).toContain('Hand over');
    expect(html).toContain('Not counted yet');
    expect(html).not.toContain('Adjustment');
    expect(html).not.toContain('Settings');
    expect(html).not.toContain('Open box');
  });
  it('makes All branches read-only even for an admin', () => {
    const html = render(
      <BoxCards
        boxes={[box]}
        admin
        userId="employee"
        canWrite={false}
        onAction={() => {}}
        onStatement={() => {}}
      />
    );
    expect(html).toContain('Statement');
    expect(html).not.toContain('Close day');
    expect(html).not.toContain('Hand over');
    expect(html).not.toContain('Settings');
  });
  it.each(['loading', 'empty', 'error', 'no-access'] as const)(
    'has a bilingual %s state',
    (kind) => {
      const html = render(<State kind={kind} />);
      expect(html).toContain(' / ');
      expect(html).toContain('role=');
    }
  );
});
