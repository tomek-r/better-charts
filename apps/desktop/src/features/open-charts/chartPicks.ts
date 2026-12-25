import { useMemo } from 'react';
import type { BridgeActions } from '../bridge/bridgeSession';
import { useActiveChart, useChartGroup, useOpenCharts } from './OpenChartsProvider';
import { chartPicksOf } from './syncedChartPicks';

/**
 * The picks the window's surfaces offer: a symbol or interval pick reaches the active chart first and, while
 * the group syncs it, every other open chart through its own session in the same turn. A window with no group
 * picks on its active chart alone.
 */
export function useChartPicks(): BridgeActions {
  const activeChart = useActiveChart();
  const charts = useOpenCharts();
  const sync = useChartGroup()?.sync;
  return useMemo(
    () => (sync === undefined ? activeChart.session.actions : chartPicksOf({ activeChart, charts, sync })),
    [activeChart, charts, sync],
  );
}
