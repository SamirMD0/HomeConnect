import { ReceiveScreen } from '../../../src/stock/ReceiveScreen';
import { FeatureGate } from '../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="receive" title="Receive from supplier"><ReceiveScreen /></FeatureGate>; }
