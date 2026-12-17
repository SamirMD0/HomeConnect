import { CountScreen } from '../../../src/stock/CountScreen';
import { FeatureGate } from '../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="count" title="Stock count"><CountScreen /></FeatureGate>; }
