import { useEffect } from 'react';
import { linkDateRange, linkMoments } from './linkedTimes';
import { useActiveChartKey, useChartGroup, useOpenCharts } from './OpenChartsProvider';

/**
 * Links the open charts' times while the group's switches say so: with Date range on every other chart
 * shows the range the active chart shows, and with Time on a moment picked on one chart reaches the
 * others, which is the same thing as long as Date range is off.
 */
export function useTimeSync(): void {
  const charts = useOpenCharts();
  const activeKey = useActiveChartKey();
  const group = useChartGroup();
  const time = group?.sync.time ?? false;
  const dateRange = group?.sync.dateRange ?? false;
  // The link is anchored on the active chart, so another chart taking over links them again.
  useEffect(() => {
    if (!dateRange || charts.length < 2) {
      return;
    }
    return linkDateRange(charts, activeKey);
  }, [activeKey, charts, dateRange]);
  // Charts that show the same dates already show the moment a click picked, so Date range does this work.
  useEffect(() => {
    if (!time || dateRange || charts.length < 2) {
      return;
    }
    return linkMoments(charts);
  }, [charts, dateRange, time]);
}
