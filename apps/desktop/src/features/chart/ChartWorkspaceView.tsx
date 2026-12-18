import { useEffect, useState } from 'react';
import { SettingsIcon } from '../../shared/ui/icons/sharedIcons';
import { ChartTitle } from './header/ChartTitle';
import { ChartQuotes } from './header/ChartQuotes';
import { ChartTimeframes } from './timeframes/ChartTimeframes';
import { IndicatorsButton } from '../indicators/IndicatorsButton';
import { ChartBarStyleMenu } from './barStyleMenu/ChartBarStyleMenu';
import { ChartCanvas } from './ChartCanvas';
import { ChartTimeZoneControl } from './timeZone/ChartTimeZoneControl';
import { ChartPartialClose } from '../partial-close/ChartPartialClose';
import { useChartDrawn } from './useChartDrawn';
import { createTauriChartDrawingStore, type ChartDrawingStore } from './drawingPersistence/chartDrawingStore';
import { useChartDrawingPersistence } from './drawingPersistence/useChartDrawingPersistence';
import { ChartHistoryProvider } from './history/ChartHistoryProvider';
import { ChartHistoryButtons } from './history/ChartHistoryButtons';
import { useChartHistoryRecorder } from './history/useChartHistoryRecorder';
import { ChartDrawingToolbar } from '../tools/drawingToolbar/ChartDrawingToolbar';
import { FavoriteDrawingToolsBar } from '../tools/favorites/FavoriteDrawingToolsBar';
import { ChartSettingsDialogHost, useOpenChartSettings } from './chartSettings/dialog/ChartSettingsDialogHost';

import { useBridgeChartState } from '../bridge/bridgeSelectors';
import { ChartIndicatorSelectionKeys } from '../indicators/ChartIndicatorSelectionKeys';
import { useOpenIndicatorActionsMenu } from '../indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { actionsMenuUnderButton } from '../indicators/indicatorActionsMenu/indicatorActionsMenuRequest';
import { indicatorPaintOrder } from '../indicators/indicatorPaintOrder';
import { useOpenIndicatorSettings } from '../indicators/IndicatorSettingsProvider';
import { indicatorsShownOn } from '../indicators/indicatorsOnTimeframe';
import { syncIndicators } from '../indicators/syncIndicators';
import { useIndicatorRowCommands } from '../indicators/useIndicatorCommands';
import { useChartResources } from './ChartWorkspaceProvider';
import { useChartSettings } from './chartSettings/ChartSettingsProvider';

/**
 * The chart's indicator runtime follows the indicators its settings keep on the chart's timeframe: a chart shows
 * the indicators its stored settings name and its timeframe grants, and attaching, changing, dropping or limiting
 * one shows the change as soon as it is saved or the chart switches timeframe. Their saved order is the order of
 * the object tree's rows, topmost first, which the chart paints as its series order, around the price bars the
 * rows stand between.
 */
function ChartIndicatorSync() {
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
function ChartIndicatorLegendCommands() {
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

/** The chart's settings, in the dialog the chart's own menu and its scales menu open. */
function ChartSettingsHeaderButton() {
  const openChartSettings = useOpenChartSettings();
  return (
    <button
      type="button"
      className="chart-header-button chart-header-icon-button"
      aria-label="Settings"
      title="Settings"
      onClick={() => openChartSettings()}
    >
      <SettingsIcon className="chart-header-icon" />
    </button>
  );
}

/** The buttons at the far right of the chart header: the chart's settings dialog. */
function ChartHeaderEndButtons() {
  return (
    <div className="chart-header-end">
      <ChartSettingsHeaderButton />
    </div>
  );
}

/** Renders nothing: hung inside the chart canvas, so the drawings live exactly as long as the chart does. */
function ChartDrawingPersistence(): null {
  // One store for the lifetime of the chart: it holds nothing but the two commands.
  const [store] = useState<ChartDrawingStore>(createTauriChartDrawingStore);
  useChartHistoryRecorder(useChartDrawingPersistence(store));
  return null;
}

export function ChartWorkspaceView() {
  const chartDrawn = useChartDrawn();
  return (
    <ChartSettingsDialogHost>
      <ChartHistoryProvider>
        <div className="chart-workspace">
          <section className={chartDrawn ? 'chart-section' : 'chart-section chart-section-waiting'}>
            <div className="chart-heading">
              <ChartTitle />
              <ChartQuotes />
            </div>
            <div className="chart-header-tools">
              <ChartTimeframes />
              <ChartBarStyleMenu />
              <IndicatorsButton />
              <ChartHistoryButtons />
              <ChartHeaderEndButtons />
            </div>
            <ChartCanvas>
              <ChartDrawingPersistence />
              <ChartIndicatorSync />
              <ChartIndicatorLegendCommands />
              <ChartIndicatorSelectionKeys />
              <ChartPartialClose />
              <ChartDrawingToolbar />
              <FavoriteDrawingToolsBar />
            </ChartCanvas>
          </section>
          <div className="chart-footer">
            <ChartTimeZoneControl />
          </div>
        </div>
      </ChartHistoryProvider>
    </ChartSettingsDialogHost>
  );
}
