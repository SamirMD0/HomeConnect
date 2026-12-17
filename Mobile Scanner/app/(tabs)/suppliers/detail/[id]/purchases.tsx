import { PurchasesScreen } from '../../../../../src/lookup/screens/PurchasesScreen';
import { FeatureGate } from '../../../../../src/navigation/FeatureGate';
export default function Screen() { return <FeatureGate feature="supplierPurchases" title="Purchases"><PurchasesScreen /></FeatureGate>; }
