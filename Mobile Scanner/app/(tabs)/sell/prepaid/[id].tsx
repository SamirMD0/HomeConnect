import { PrepaidDetailScreen } from '../../../../src/prepaid/PrepaidDetailScreen';
import { FeatureGate } from '../../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="prepaidList" title="Prepaid"><PrepaidDetailScreen /></FeatureGate>; }
