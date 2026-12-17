import { useSession } from '../session/SessionProvider';
import { featureAvailable, type GatedFeature } from './feature-availability';

/** `available('count')`: the same answer the guarded screen gives (see feature-availability). */
export function useFeature() {
  const session = useSession();
  return (feature: GatedFeature) => featureAvailable(feature, { mode: session.mode, role: session.user?.role });
}
