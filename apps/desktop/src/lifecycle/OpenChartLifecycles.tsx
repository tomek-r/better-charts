import { OpenChartScope, useOpenCharts } from '../features/open-charts/OpenChartsProvider';
import { ChartLifecycle } from './ChartLifecycle';

/**
 * The lifecycle every open chart runs for itself, each inside its own chart's scope and drawn before the
 * window's shared lifecycle, so a chart's own effects still run before the shared ones.
 */
export function OpenChartLifecycles() {
  const charts = useOpenCharts();
  return (
    <>
      {charts.map((chart) => (
        <OpenChartScope key={chart.key} chart={chart}>
          <ChartLifecycle chart={chart} />
        </OpenChartScope>
      ))}
    </>
  );
}
