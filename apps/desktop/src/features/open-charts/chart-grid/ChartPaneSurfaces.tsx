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
 * The chart's indicator runtime follows the indicators its settings keep on the chart's timeframe: a chart shows
 * the indicators its stored settings name and its timeframe grants, and attaching, changing, dropping or limiting
 * one shows the change as soon as it is saved or the chart switches timeframe. Their saved order is the order of
 * the object tree's rows, topmost first, which the chart paints as its series order, around the price bars the
 * rows stand between.
 */
export function ChartIndicatorSync() {
  const { settings } = useChartSettings();
  const { chart } = useChartResources();
  const { timeframe } = useBridgeChartState();
  const { indicators } = settings;

  useEffect(() => {
    if (chart.current === null) {
      return;
    }
    const shownIndicators = indicatorsShownOn(indicators, timeframe);
    syncIndicators(chart.current.indicators, shownIndicators);
    chart.current.indicators.setPaintOrder(indicatorPaintOrder(shownIndicators));
  }, [chart, indicators, timeframe]);

  return null;
}

/**
 * Hands the chart's indicator legend the app's row commands while it is mounted: the legend asks to
 * open a settings dialog, to hide or show an indicator, to remove it, to open its actions menu, to save the
 * heights the pane separators were dragged to, or to save the collapse of its rows, and the app saves that so
 * the chart follows.
 */
export function ChartIndicatorLegendCommands() {
  const { chart } = useChartResources();
  const { setHidden, remove, setPaneHeights, setLegendCollapsed } = useIndicatorRowCommands();
  const openSettings = useOpenIndicatorSettings();
  const openIndicatorActionsMenu = useOpenIndicatorActionsMenu();

  useEffect(() => {
    if (chart.current === null) {
      return;
    }
    const controller = chart.current;
    controller.setIndicatorCommands({
      openSettings,
      setHidden,
      remove,
      setPaneHeights,
      setLegendCollapsed,
      openActionsMenu: (instanceId, button) => openIndicatorActionsMenu(actionsMenuUnderButton(instanceId, button)),
    });
    return () => controller.setIndicatorCommands(null);
  }, [chart, openIndicatorActionsMenu, openSettings, setHidden, remove, setPaneHeights, setLegendCollapsed]);

  return null;
}

/** Renders nothing: hung inside the chart canvas, so the drawings live exactly as long as the chart does. */
export function ChartDrawingPersistence(): null {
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
