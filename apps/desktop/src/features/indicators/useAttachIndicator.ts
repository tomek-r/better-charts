import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { useChartSettings } from '../chart/chartSettings/ChartSettingsProvider';
import { withIndicators } from '../chart/chartSettings/chartSettings';
import type { SavedIndicator } from '../chart/chartSettings/savedIndicators';
import type { ChartLayerEntry } from '../chart/engine/drawings/chartDrawings';
import { highestPricePaneZOrder, pricePaneRows } from '../object-tree/pricePaneRows';
import type { RegisteredChartIndicatorPlugin } from './registry';

/** The pane whose plots share the drawings' paint order; a plugin of that pane is saved with a height in it. */
const PRICE_PANE = 'overlay';

/**
 * Adds an indicator to the chart with its default settings, by saving it with the chart's settings; the
 * chart's indicator runtime follows them, so the indicator shows as soon as the chart keeps it.
 */
export function useAttachIndicator(): (plugin: RegisteredChartIndicatorPlugin) => void {
  const { settings, keep } = useChartSettings();
  const { chart } = useChartResources();

  return (plugin) => {
    const indicator = newIndicator(plugin, chart.current?.drawings.layerList() ?? [], settings.indicators);
    keep(withIndicators(settings, [...settings.indicators, indicator]));
  };
}

/**
 * One indicator as the app saves it. A price-pane one lands one height over the pane's highest row, so the indicator
 * the user just added paints over everything the pane holds; an indicator with a pane of its own paints there, so it
 * needs no height.
 */
function newIndicator(
  plugin: RegisteredChartIndicatorPlugin,
  layers: readonly ChartLayerEntry[],
  saved: readonly SavedIndicator[],
): SavedIndicator {
  const entry = { instanceId: crypto.randomUUID(), definitionId: plugin.id, settings: {} };
  if (plugin.pane !== PRICE_PANE) {
    return entry;
  }
  return { ...entry, zOrder: highestPricePaneZOrder(pricePaneRows(layers, saved)) + 1 };
}
