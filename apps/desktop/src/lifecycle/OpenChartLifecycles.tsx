import { OpenChartScope, useAllLiveCharts, useOpenCharts } from '../features/open-charts/OpenChartsProvider';
import { ChartLifecycle } from './ChartLifecycle';

/**
 * The lifecycle every live chart runs for itself (visible and cached hidden tabs), each inside its own
 * scope and drawn before the window's shared lifecycle.
 */
export function OpenChartLifecycles() {
  const visibleCharts = useOpenCharts();
  const allCharts = useAllLiveCharts();
  const visibleKeys = new Set(visibleCharts.map((chart) => chart.key));
  return (
    <>
      {allCharts.map((chart) => (
        <OpenChartScope key={chart.key} chart={chart}>
          <ChartLifecycle chart={chart} hidden={!visibleKeys.has(chart.key)} />
        </OpenChartScope>
      ))}
    </>
  );
}
