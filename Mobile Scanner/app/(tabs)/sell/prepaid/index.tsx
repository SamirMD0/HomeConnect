import { PrepaidListScreen } from '../../../../src/prepaid/PrepaidListScreen';
import { FeatureGate } from '../../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="prepaidList" title="Prepaid"><PrepaidListScreen /></FeatureGate>; }
