import type { BrokerSymbol } from '../../shared/bridge/types';
import type { BridgeActions } from '../bridge/bridgeSession';
import type { ChartSync } from '../chart-groups/chartGroups';
import type { OpenChart } from './openChart';

/** What one window's picks take: the chart they start at, its group's other open charts, its switches. */
interface ChartPicksOptions {
  readonly activeChart: OpenChart;
  readonly charts: readonly OpenChart[];
  readonly sync: ChartSync;
}

/** One pick a surface makes: one chart's own action, answered with what it asks the bridge. */
type ChartPick = (chart: OpenChart) => Promise<void>;

/**
 * Starts `pick` on every chart `pickedCharts` holds in the same turn: each action sets its chart's state
 * before its first await, so a later pick can never overtake an earlier one.
 */
async function pickCharts(pickedCharts: readonly OpenChart[], pick: ChartPick): Promise<void> {
  await Promise.all(pickedCharts.map((chart) => pick(chart)));
}

/**
 * The picks of a window whose group syncs its charts: a pick starts on the active chart first and, while the
 * group syncs what that pick changes, on every other open chart in the same turn, so a later pick can never
 * overtake an earlier one.
 */
export function chartPicksOf({ activeChart, charts, sync }: ChartPicksOptions): BridgeActions {
  const others = charts.filter((chart) => chart.key !== activeChart.key);

  const chooseSymbol = async (brokerSymbol: BrokerSymbol): Promise<void> => {
    const pickedCharts = sync.symbol ? [activeChart, ...others] : [activeChart];
    await pickCharts(pickedCharts, (chart) => chart.session.actions.chooseSymbol(brokerSymbol));
  };

  const chooseSymbolByName = async (symbol: string): Promise<void> => {
    const pickedCharts = sync.symbol ? [activeChart, ...others] : [activeChart];
    await pickCharts(pickedCharts, (chart) => chart.session.actions.chooseSymbolByName(symbol));
  };

  const requestInterval = async (wire: string): Promise<void> => {
    const pickedCharts = sync.interval ? [activeChart, ...others] : [activeChart];
    await pickCharts(pickedCharts, (chart) => chart.session.actions.requestInterval(wire));
  };

  return { requestInterval, chooseSymbol, chooseSymbolByName };
}
