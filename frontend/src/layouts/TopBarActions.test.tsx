import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PageJump, jumpSections } from './PageJump';
import { LockedMail, UserAvatar } from './TopBarActions';

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: 'ADMIN', fullName: 'Sam Owner' } }),
}));

describe('PageJump', () => {
  it('renders a working, labelled search trigger', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <PageJump />
      </MemoryRouter>,
    );
    expect(html).toContain('aria-label="Jump to a page"');
    expect(html).not.toContain('disabled=""');
  });
});

describe('UserAvatar', () => {
  it('renders the first initial of the full name', () => {
    const html = renderToStaticMarkup(<UserAvatar name="samir mardini" />);
    expect(html).toContain('>S<');
    expect(html).toContain('aria-label="Account: samir mardini"');
  });

  it('renders a question mark when no name is supplied', () => {
    const html = renderToStaticMarkup(<UserAvatar />);
    expect(html).toContain('>?<');
  });

  it('is NOT disabled (functional button, menu is for later)', () => {
    const html = renderToStaticMarkup(<UserAvatar name="samir" />);
    expect(html).not.toContain('disabled=""');
  });
});

it('excludes locked applications and unauthorized routes from page jump', () => {
  for (const role of ['ADMIN', 'EMPLOYEE', 'ACCOUNTANT'] as const) {
    const pages = jumpSections(role).flatMap(section => section.items);
    expect(pages.some(item => /chat|calls|calendar|email|file manager|notes|to do|workflow/i.test(item.label.en))).toBe(false);
    expect(pages.some(item => item.path === '/accounting')).toBe(role === 'ADMIN');
    expect(pages.some(item => item.path === '/inventory/onboarding')).toBe(role === 'ADMIN');
    expect(pages.some(item => item.path === '/sales-returns')).toBe(true);
  }
});

it('keeps mail visible and disabled', () => {
  const html = renderToStaticMarkup(<LockedMail />);
  expect(html).toContain('aria-label="Email, locked"');
  expect(html).toContain('disabled=""');
  expect(html).not.toContain('href=');
});

it('offers the Accounts page only to a super admin', () => {
  const paths = (isSuperAdmin?: boolean) =>
    jumpSections('ADMIN', isSuperAdmin).flatMap(section => section.items.map(item => item.path));
  expect(paths(true)).toContain('/settings/accounts');
  expect(paths()).not.toContain('/settings/accounts');
});
