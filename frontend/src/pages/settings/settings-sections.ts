import type React from 'react';
import type { BilingualText } from '../../components/ui/BilingualLabel';
import { AccountsPanel } from '../../features/accounts/AccountsPanel';
import { BackupRestorePanel } from '../../features/backup/components/BackupRestorePanel';
import { BranchesPanel } from '../../features/branches/BranchesPanel';
import { DiagnosticsPanel } from '../../features/diagnostics/components/DiagnosticsPanel';
import { BusinessSettingsPanel } from '../../features/documents/components/BusinessSettingsPanel';
import { ExchangeRatePanel } from '../../features/exchange-rates/components/ExchangeRatePanel';
import { MaintenancePanel } from '../../features/maintenance/components/MaintenancePanel';
import { PhoneCloudSyncPanel } from '../../features/sync/PhoneCloudSyncPanel';
import { TaxSettingsPanel } from '../../features/tax/TaxSettingsPanel';
import { UpdateSettingsPanel } from '../../features/updates/UpdateSettingsPanel';

export type SettingsSectionId = 'general' | 'accounts' | 'branches' | 'sync' | 'backup' | 'updates' | 'diagnostics';

export interface SettingsSection {
  title: BilingualText;
  description: string;
  adminOnly: boolean;
  superAdminOnly?: boolean;
  panels: React.ComponentType[];
}

/** One settings page per entry; the sidebar's Settings dropdown links to each. */
export const SETTINGS_SECTIONS: Record<SettingsSectionId, SettingsSection> = {
  general: {
    title: { en: 'General', ar: 'عام' },
    description: 'Business details, tax and the exchange rate.',
    adminOnly: true,
    panels: [BusinessSettingsPanel, TaxSettingsPanel, ExchangeRatePanel],
  },
  accounts: {
    title: { en: 'Accounts', ar: 'الحسابات' },
    description: 'Who can sign in, their role and their branches.',
    adminOnly: true,
    superAdminOnly: true,
    panels: [AccountsPanel],
  },
  branches: {
    title: { en: 'Branches', ar: 'الفروع' },
    description: 'Shop branches and where stock lives.',
    adminOnly: true,
    panels: [BranchesPanel],
  },
  sync: {
    title: { en: 'Phone Sync', ar: 'مزامنة الهاتف' },
    description: 'Pair staff phones and the cloud copy they read from.',
    adminOnly: true,
    panels: [PhoneCloudSyncPanel],
  },
  backup: {
    title: { en: 'Backup & Maintenance', ar: 'النسخ والصيانة' },
    description: 'Local backup, restore and operational safety controls.',
    adminOnly: true,
    panels: [BackupRestorePanel, MaintenancePanel],
  },
  updates: {
    title: { en: 'Updates', ar: 'التحديثات' },
    description: 'App version and update channel.',
    adminOnly: false,
    panels: [UpdateSettingsPanel],
  },
  diagnostics: {
    title: { en: 'Diagnostics', ar: 'التشخيص' },
    description: 'System health checks for troubleshooting.',
    adminOnly: true,
    panels: [DiagnosticsPanel],
  },
};

export function isSettingsSectionId(value: string | undefined): value is SettingsSectionId {
  return value !== undefined && Object.prototype.hasOwnProperty.call(SETTINGS_SECTIONS, value);
}
