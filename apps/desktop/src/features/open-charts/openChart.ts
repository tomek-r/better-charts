import type { SharedBridge } from '../bridge/SharedBridgeProvider';
import { createBridgeSession, type BridgeSession } from '../bridge/bridgeSession';
import type { SelectionStorage } from '../bridge/lastChartSelection/chartSelectionRecord';
import { createChartWorkspace, type ChartWorkspace } from '../chart/workspace/chartWorkspace';
import { createChartSettingsRecord, type ChartSettingsRecord } from '../chart/chartSettings/chartSettingsRecord';
import { createChartHistoryRecord, type ChartHistoryRecord } from '../chart/history/chartHistoryRecord';

/**
 * One open chart: the four records a chart is drawn, connected, configured and undone from. Its key
 * names it among the charts the window has open, so the surfaces shared by every chart follow it.
 */
export interface OpenChart {
  readonly key: string;
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly settings: ChartSettingsRecord;
  readonly history: ChartHistoryRecord;
}

/** What naming one open chart takes: the bridge part every chart shares, its key and the chart it draws. */
interface OpenChartCreation {
  shared: SharedBridge;
  key: string;
  /** The saved chart it draws; absent when the window had no saved group to open. */
  chartId?: string;
  /** Where this chart's saved selections live; the window's own storage when absent. */
  selectionStorage?: SelectionStorage | undefined;
}

/** Creates one open chart's four records, the workspace and the settings named after the chart it draws. */
export function createOpenChart({ shared, key, chartId, selectionStorage }: OpenChartCreation): OpenChart {
  const workspace = createChartWorkspace(chartId);
  return {
    key,
    workspace,
    session: createBridgeSession({ shared, workspace, selectionStorage }),
    settings: createChartSettingsRecord(chartId),
    history: createChartHistoryRecord(),
  };
}
