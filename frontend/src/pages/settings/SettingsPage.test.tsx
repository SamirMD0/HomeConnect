import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';
import { PairingQrCode } from '../../features/scanner/components/PairingQrCode';

const { authMock } = vi.hoisted(() => ({
  authMock: {
    user: { id: 'admin', username: 'admin', fullName: 'Admin', role: 'ADMIN' },
  },
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => authMock,
}));

vi.mock('../../features/backup/components/BackupRestorePanel', () => ({
  BackupRestorePanel: () => <section>Backup panel rendered</section>,
}));

vi.mock('../../features/diagnostics/components/DiagnosticsPanel', () => ({
  DiagnosticsPanel: () => <section>Diagnostics panel rendered</section>,
}));

vi.mock('../../features/maintenance/components/MaintenancePanel', () => ({
  MaintenancePanel: () => <section>Maintenance panel rendered</section>,
}));

vi.mock('../../features/exchange-rates/components/ExchangeRatePanel', () => ({
  ExchangeRatePanel: () => <section>Exchange rate panel rendered</section>,
}));

vi.mock('../../features/documents/components/BusinessSettingsPanel', () => ({
  BusinessSettingsPanel: () => <section>Business settings panel rendered</section>,
}));

vi.mock('../../features/tax/TaxSettingsPanel', () => ({
  TaxSettingsPanel: () => <section>Tax settings panel rendered</section>,
}));

vi.mock('../../features/branches/BranchesPanel', () => ({
  BranchesPanel: () => <section>Branches panel rendered</section>,
}));

describe('SettingsPage', () => {
  it('keeps a cloud pairing token out of QR accessibility text and rendered HTML', () => {
    const html = renderToStaticMarkup(<PairingQrCode url={JSON.stringify({ token: 'one-time-private-token' })} label="Cloud phone pairing QR" />);
    expect(html).toContain('Cloud phone pairing QR');
    expect(html).not.toContain('one-time-private-token');
  });
  beforeEach(() => {
    authMock.user = { id: 'admin', username: 'admin', fullName: 'Admin', role: 'ADMIN' };
  });

  it('renders backup controls for admins', () => {
    const html = renderToStaticMarkup(<MemoryRouter><SettingsPage /></MemoryRouter>);

    expect(html).toContain('Settings');
    expect(html).toContain('Backup panel rendered');
    expect(html).toContain('Maintenance panel rendered');
    expect(html).toContain('Exchange rate panel rendered');
    expect(html).toContain('Business settings panel rendered');
    expect(html).toContain('Branches panel rendered');
    expect(html).toContain('Tax settings panel rendered');
    expect(html).toContain('Phone cloud sync');
  });

  it('hides backup and maintenance controls from non-admin users', () => {
    authMock.user = { id: 'employee', username: 'employee', fullName: 'Employee', role: 'EMPLOYEE' };

    const html = renderToStaticMarkup(<MemoryRouter><SettingsPage /></MemoryRouter>);

    expect(html).toContain('Settings are admin-only');
    expect(html).not.toContain('Backup panel rendered');
    expect(html).not.toContain('Maintenance panel rendered');
    expect(html).not.toContain('Exchange rate panel rendered');
    expect(html).not.toContain('Business settings panel rendered');
    expect(html).not.toContain('Branches panel rendered');
    expect(html).not.toContain('Tax settings panel rendered');
    expect(html).not.toContain('Phone cloud sync');
  });
});
