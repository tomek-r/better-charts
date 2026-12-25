import { useEffect, useState } from 'react';
import { ChartPartialClose } from '../../partial-close/ChartPartialClose';
import { ChartDrawingToolbar } from '../../tools/drawingToolbar/ChartDrawingToolbar';
import { FavoriteDrawingToolsBar } from '../../tools/favorites/FavoriteDrawingToolsBar';
import { useBridgeChartState } from '../../bridge/bridgeSelectors';
import { useOpenIndicatorActionsMenu } from '../../indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { actionsMenuUnderButton } from '../../indicators/indicatorActionsMenu/indicatorActionsMenuRequest';
import { indicatorPaintOrder } from '../../indicators/indicatorPaintOrder';
import { useOpenIndicatorSettings } from '../../indicators/IndicatorSettingsProvider';
import { indicatorsShownOn } from '../../indicators/indicatorsOnTimeframe';
import { syncIndicators } from '../../indicators/syncIndicators';
import { useIndicatorRowCommands } from '../../indicators/useIndicatorCommands';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { useChartSettings } from '../../chart/chartSettings/ChartSettingsProvider';
import { createTauriChartDrawingStore, type ChartDrawingStore } from '../../chart/drawingPersistence/chartDrawingStore';
import { useChartDrawingPersistence } from '../../chart/drawingPersistence/useChartDrawingPersistence';
import { useChartHistoryRecorder } from '../../chart/history/useChartHistoryRecorder';
import { useActiveChartKey } from '../OpenChartsProvider';
import type { OpenChart } from '../openChart';

/**
 * Applies the indicators the stored settings keep on the chart timeframe, so saving a change or switching
 * timeframe takes effect at once. Row order, topmost first, is the series paint order around the price bars.
 */
export function ChartIndicatorSync() {
  const { settings } = useChartSettings();
  const { chart } = useChartResources();
  const { timeframe } = useBridgeChartState();
  const { indicators } = settings;

  useEffect(() => {
    const chartInstance = chart.current;
    if (chartInstance === null) {
      return;
    }
    const shownIndicators = indicatorsShownOn(indicators, timeframe);
    syncIndicators(chartInstance.indicators, shownIndicators);
    chartInstance.indicators.setPaintOrder(indicatorPaintOrder(shownIndicators));
  }, [chart, indicators, timeframe]);

  return null;
}

export function ChartIndicatorLegendCommands() {
  const { chart } = useChartResources();
  const { setHidden, remove, setPaneHeights, setLegendCollapsed } = useIndicatorRowCommands();
  const openSettings = useOpenIndicatorSettings();
  const openIndicatorActionsMenu = useOpenIndicatorActionsMenu();

  useEffect(() => {
    // The commands are cleared through the captured instance: the ref may point at another chart by unmount.
    const chartInstance = chart.current;
    if (chartInstance === null) {
      return;
    }
    chartInstance.setIndicatorCommands({
      openSettings,
      setHidden,
      remove,
      setPaneHeights,
      setLegendCollapsed,
      openActionsMenu: (instanceId, button) => openIndicatorActionsMenu(actionsMenuUnderButton(instanceId, button)),
    });
    return () => chartInstance.setIndicatorCommands(null);
  }, [chart, openIndicatorActionsMenu, openSettings, setHidden, remove, setPaneHeights, setLegendCollapsed]);

  return null;
}

/** Hung inside the chart canvas, so the drawings live exactly as long as the chart does. */
export function ChartDrawingPersistence() {
  // One store for the lifetime of the chart: it holds nothing but the two commands.
  const [store] = useState<ChartDrawingStore>(createTauriChartDrawingStore);
  useChartHistoryRecorder(useChartDrawingPersistence(store));
  return null;
}

/** Everything every open chart hangs over its own canvas: its drawings, its indicators and its partial close. */
export function ChartPaneSurfaces() {
  return (
    <>
      <ChartDrawingPersistence />
      <ChartIndicatorSync />
      <ChartIndicatorLegendCommands />
      <ChartPartialClose />
    </>
  );
}

/** The drawing tools of the chart the window follows, drawn in that chart's pane alone. */
export function ActivePaneDrawingTools({ chart }: { chart: OpenChart }) {
  const activeKey = useActiveChartKey();
  if (chart.key !== activeKey) {
    return null;
  }
  return (
    <>
      <ChartDrawingToolbar />
      <FavoriteDrawingToolsBar />
    </>
  );
}
