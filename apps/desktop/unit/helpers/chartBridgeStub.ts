import type { ChartBridge } from '../../src/features/bridge/chartBridge';

/**
 * A chart bridge a unit test drives through its commands alone: `invoke` answers the commands and every listener
 * registers at once without delivering anything, so the test decides what the chart hears.
 */
export function stubChartBridge(commands: Pick<ChartBridge, 'invoke'>): ChartBridge {
  return {
    invoke: commands.invoke,
    listen: () => Promise.resolve(() => undefined),
  };
}
