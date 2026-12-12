import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsIndexRedirect, SettingsSectionPage } from './SettingsSectionPage';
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

vi.mock('../../features/updates/UpdateSettingsPanel', () => ({
  UpdateSettingsPanel: () => <section>Updates panel rendered</section>,
}));

vi.mock('../../features/sync/PhoneCloudSyncPanel', () => ({
  PhoneCloudSyncPanel: () => <section>Phone sync panel rendered</section>,
}));

vi.mock('../../features/branches/BranchesPanel', () => ({
  BranchesPanel: () => <section>Branches panel rendered</section>,
}));

function render(path: string) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings" element={<SettingsIndexRedirect />} />
        <Route path="/settings/:sectionId" element={<SettingsSectionPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const allPanels = [
  'Business settings panel rendered',
  'Tax settings panel rendered',
  'Exchange rate panel rendered',
  'Branches panel rendered',
  'Phone sync panel rendered',
  'Backup panel rendered',
  'Maintenance panel rendered',
  'Diagnostics panel rendered',
  'Updates panel rendered',
];

function panelsIn(html: string) {
  return allPanels.filter((panel) => html.includes(panel));
}

describe('SettingsSectionPage', () => {
  it('keeps a cloud pairing token out of QR accessibility text and rendered HTML', () => {
    const html = renderToStaticMarkup(<PairingQrCode url={JSON.stringify({ token: 'one-time-private-token' })} label="Cloud phone pairing QR" />);
    expect(html).toContain('Cloud phone pairing QR');
    expect(html).not.toContain('one-time-private-token');
  });

  beforeEach(() => {
    authMock.user = { id: 'admin', username: 'admin', fullName: 'Admin', role: 'ADMIN' };
  });

  it('shows business, tax and exchange rate on General', () => {
    const html = render('/settings/general');
    expect(html).toContain('General');
    expect(panelsIn(html)).toEqual(['Business settings panel rendered', 'Tax settings panel rendered', 'Exchange rate panel rendered']);
  });

  it('gives each section only its own panels', () => {
    expect(panelsIn(render('/settings/branches'))).toEqual(['Branches panel rendered']);
    expect(panelsIn(render('/settings/sync'))).toEqual(['Phone sync panel rendered']);
    expect(panelsIn(render('/settings/backup'))).toEqual(['Backup panel rendered', 'Maintenance panel rendered']);
    expect(panelsIn(render('/settings/updates'))).toEqual(['Updates panel rendered']);
    expect(panelsIn(render('/settings/diagnostics'))).toEqual(['Diagnostics panel rendered']);
  });

  it('keeps admin sections away from employees', () => {
    authMock.user = { id: 'employee', username: 'employee', fullName: 'Employee', role: 'EMPLOYEE' };
    for (const path of ['/settings/general', '/settings/branches', '/settings/sync', '/settings/backup', '/settings/diagnostics']) {
      expect(panelsIn(render(path)), path).toEqual([]);
    }
  });

  it('lets employees open Updates', () => {
    authMock.user = { id: 'employee', username: 'employee', fullName: 'Employee', role: 'EMPLOYEE' };
    expect(panelsIn(render('/settings/updates'))).toEqual(['Updates panel rendered']);
  });

  it('renders no panel for an unknown section', () => {
    expect(panelsIn(render('/settings/nope'))).toEqual([]);
  });
});
