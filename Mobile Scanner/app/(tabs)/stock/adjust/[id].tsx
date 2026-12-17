import { AdjustScreen } from '../../../../src/stock/AdjustScreen';
import { FeatureGate } from '../../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="adjust" title="Adjust stock"><AdjustScreen /></FeatureGate>; }
