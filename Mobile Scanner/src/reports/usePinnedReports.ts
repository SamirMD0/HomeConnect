import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { BarChart3 } from 'lucide-react-native';
import { REPORT_CATALOG } from '@shared/report-catalog';
import { useLookup } from '../lookup/useLookup';
import type { ReportTile } from '../kit';
import { cachedFigure, pinnedReports, reportName } from './reports-hub';

/**
 * The pinned report tiles (Home and the Reports hub). A tile shows a figure
 * only when this month's answer for that report is already cached; it never
 * asks the PC just to fill a tile.
 */
export function usePinnedReports(): ReportTile[] {
  const { key } = useLookup(),
    router = useRouter(),
    queryClient = useQueryClient();
  // Every cached report answer: [...scope, 'lookup', 'report', params].
  const prefix = key('report').slice(0, -1);
  const cached = queryClient.getQueriesData({ queryKey: prefix });
  return pinnedReports.map((pin) => {
    const report = REPORT_CATALOG.find((item) => item.id === pin.id);
    const slice = report && 'slice' in report ? report.slice : pin.id;
    const hit = cached.find(([queryKey, data]) => {
      const params = queryKey[queryKey.length - 1] as { id?: string; period?: string } | undefined;
      return params?.id === pin.id && params.period === 'thisMonth' && data !== undefined;
    });
    return {
      key: pin.id,
      title: reportName(pin.id),
      icon: BarChart3,
      figure: hit ? cachedFigure(slice, hit[1], pin.headline) : undefined,
      onPress: () => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id: pin.id } }),
    };
  });
}
