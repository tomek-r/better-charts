import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import type { SharedBridge } from '../bridge/SharedBridgeProvider';
import { createOpenChart, type OpenChart } from './openChart';

/** The key the chart a window opens on is known by, until a saved layout names the chart it draws. */
const FIRST_CHART_KEY = 'chart-1';

/** The charts a window has open, and which of them its shared surfaces follow. */
export interface OpenChartsFields {
  charts: readonly OpenChart[];
  /** The key of the chart the header, the order ticket and the settings read. */
  activeKey: string;
}

export type OpenChartsStore = FieldStore<OpenChartsFields>;

/** A window's open charts: the one chart it opens on, active, drawn without a saved chart id yet. */
export function createOpenChartsStore(shared: SharedBridge): OpenChartsStore {
  return createFieldStore<OpenChartsFields>({
    charts: [createOpenChart({ shared, key: FIRST_CHART_KEY })],
    activeKey: FIRST_CHART_KEY,
  });
}

/** The chart `activeKey` names; a key no chart has is a broken invariant, so it throws naming that key. */
export function activeChartOf(state: OpenChartsFields): OpenChart {
  const active = state.charts.find((chart) => chart.key === state.activeKey);
  if (active === undefined) {
    throw new Error(`No open chart has the key "${state.activeKey}".`);
  }
  return active;
}
