import type { ReactNode } from 'react';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { featureAvailable, unavailableMessage, type GatedFeature } from './feature-availability';

/**
 * A screen's own guard, from the same rule that hides its entries. Reached only through
 * a stale link or notification, since no entry is shown when the feature is unavailable.
 */
export function FeatureGate({ feature, title, children }: { feature: GatedFeature; title: string; children: ReactNode }) {
  const session = useSession();
  if (!featureAvailable(feature, { mode: session.mode, role: session.user?.role }))
    return <EmptyState title={title} message={unavailableMessage(feature, session.mode)} />;
  return <>{children}</>;
}
