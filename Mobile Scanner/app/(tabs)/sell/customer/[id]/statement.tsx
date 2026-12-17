import { FeatureGate } from '../../../../../src/navigation/FeatureGate';
import { StatementScreen } from '../../../../../src/lookup/screens/StatementScreen';
export default function CustomerStatement() {
  return <FeatureGate feature="statement" title="Statement"><StatementScreen party="customer" /></FeatureGate>;
}
