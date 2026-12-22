import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { isSettingsSectionId, SETTINGS_SECTIONS } from './settings-sections';

/** /settings lands admins on General and everyone else on Updates. */
export const SettingsIndexRedirect: React.FC = () => {
  const { user } = useAuth();
  return <Navigate to={user?.role === 'ADMIN' ? '/settings/general' : '/settings/updates'} replace />;
};

export const SettingsSectionPage: React.FC = () => {
  const { sectionId } = useParams();
  const { user } = useAuth();

  if (!isSettingsSectionId(sectionId)) return <Navigate to="/settings" replace />;
  const section = SETTINGS_SECTIONS[sectionId];
  if ((section.adminOnly && user?.role !== 'ADMIN') || (section.superAdminOnly && !user?.isSuperAdmin)) {
    return <Navigate to="/settings/updates" replace />;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="flex items-baseline gap-3 text-2xl font-bold text-slate-900">
          <span>{section.title.en}</span>
          <span dir="rtl" className="text-base font-medium text-slate-500">
            {section.title.ar}
          </span>
        </h1>
        <p className="mt-1 text-sm text-slate-500">{section.description}</p>
      </div>
      {section.panels.map((Panel, index) => (
        <Panel key={index} />
      ))}
    </div>
  );
};
