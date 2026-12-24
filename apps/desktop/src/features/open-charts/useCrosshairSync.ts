import { useEffect } from 'react';
import { linkCrosshairs } from './linkedCrosshairs';
import { useChartGroup, useOpenCharts } from './OpenChartsProvider';

/**
 * Links the open charts' crosshairs while the group's Crosshair switch is on and more than one chart is
 * open, and unlinks them otherwise, so no crosshair stays behind when the switch goes off or a chart leaves.
 */
export function useCrosshairSync(): void {
  const charts = useOpenCharts();
  const crosshair = useChartGroup()?.sync.crosshair ?? false;
  useEffect(() => {
    if (!crosshair || charts.length < 2) {
      return;
    }
    return linkCrosshairs(charts);
  }, [charts, crosshair]);
}
