import React from 'react';
import { BackupRestorePanel } from '../../features/backup/components/BackupRestorePanel';
import { DiagnosticsPanel } from '../../features/diagnostics/components/DiagnosticsPanel';
import { MaintenancePanel } from '../../features/maintenance/components/MaintenancePanel';
import { ExchangeRatePanel } from '../../features/exchange-rates/components/ExchangeRatePanel';
import { BusinessSettingsPanel } from '../../features/documents/components/BusinessSettingsPanel';
import { BranchesPanel } from '../../features/branches/BranchesPanel';
import { useAuth } from '../../hooks/useAuth';
import { UpdateSettingsPanel } from '../../features/updates/UpdateSettingsPanel';
import { PhoneCloudSyncPanel } from '../../features/sync/PhoneCloudSyncPanel';
import { TaxSettingsPanel } from '../../features/tax/TaxSettingsPanel';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();

  if (user?.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-3xl rounded-lg border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-xl font-semibold">Settings are admin-only</h1>
        <p className="mt-2 text-sm">Backup and restore controls are restricted to admins.</p>
        <div className="mt-4"><UpdateSettingsPanel /></div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Local backup, restore, and operational safety controls.
        </p>
      </div>

      <BackupRestorePanel />

      <UpdateSettingsPanel />

      <BusinessSettingsPanel />

      <BranchesPanel />

      <PhoneCloudSyncPanel />

      <ExchangeRatePanel />

      <TaxSettingsPanel />

      <div className="mt-8">
        <MaintenancePanel />
      </div>

      <div className="mt-8">
        <DiagnosticsPanel />
      </div>
    </div>
  );
};
