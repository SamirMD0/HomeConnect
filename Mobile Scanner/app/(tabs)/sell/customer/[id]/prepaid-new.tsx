import { PrepaidCreateScreen } from '../../../../../src/prepaid/PrepaidCreateScreen';
import { FeatureGate } from '../../../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="prepaidNew" title="Prepaid purchase"><PrepaidCreateScreen /></FeatureGate>; }
