import { useEffect, useState, type ReactNode } from 'react';
import { AppLifecycle } from '../../lifecycle/AppLifecycle';
import { OpenChartLifecycles } from '../../lifecycle/OpenChartLifecycles';
import { isToolShortcut } from '../../shared/ui/keyboard/shortcutKeys';
import { useKeepMousePointerShown } from '../../shared/ui/keyboard/useKeepMousePointerShown';
import { offersTextEditing } from '../../shared/ui/textEditing/textEditingTarget';
import { AccountSwitchGuard } from '../account-switch/AccountSwitchGuard';
import { AppHeaderView } from '../app-header/AppHeaderView';
import { AppNotificationsView } from '../app-header/AppNotificationsView';
import { SharedBridgeProvider } from '../bridge/SharedBridgeProvider';
import { useTauriAvailable } from '../bridge/bridgeSelectors';
import { ChartWorkspaceView } from '../chart/ChartWorkspaceView';
import { ChartSettingsEffects } from '../chart/chartSettings/ChartSettingsEffects';
import {
  ActiveChartScope,
  OpenChartScope,
  OpenChartsProvider,
  useAllLiveCharts,
} from '../open-charts/OpenChartsProvider';
import { DrawingSettingsProvider } from '../tools/drawingSettings/DrawingSettingsProvider';
import { DrawingToolRail } from '../tools/rail/DrawingToolRail';
import { useActivateChartTool } from '../tools/rail/useActivateChartTool';
import { DrawingToolSettingsProvider, useChartDrawing } from '../tools/DrawingContextProvider';
import { CHART_TOOL_PLUGINS } from '../tools/registry';
import { ExecutionProvider } from '../execution/ExecutionProvider';
import { IndicatorSettingsProvider } from '../indicators/IndicatorSettingsProvider';
import { IndicatorActionsMenuProvider } from '../indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import { ObjectTreePanel } from '../object-tree/ObjectTreePanel';
import { OrderTicketView } from '../order-ticket/OrderTicketView';
import { OrderTicketProvider } from '../order-ticket/OrderTicketProvider';
import { SymbolChangeTicketReset } from '../order-ticket/lifecycle/SymbolChangeTicketReset';
import { AccountSummary } from '../portfolio/AccountSummary';
import { PortfolioView } from '../portfolio/PortfolioView';
import { SideDrawer } from '../side-drawers/SideDrawer';
import { useSideDrawerOpen } from '../side-drawers/SideDrawerProvider';
import { SideDrawerStrip } from '../side-drawers/SideDrawerStrip';
import { AppSettingsProvider } from '../settings/AppSettingsProvider';
import { AppSettingsView } from '../settings/AppSettingsView';
import { BridgeScreen } from '../settings/setup/BridgeScreen';
import { SetupCompleteScreen } from '../settings/setup/SetupCompleteScreen';
import { ChartTabBar } from '../chart-tabs/ChartTabBar';
import { SymbolSearchProvider } from '../symbol-search/SymbolSearchProvider';
import { SymbolSearchView } from '../symbol-search/SymbolSearchView';
import { WatchlistPanel } from '../watchlist/WatchlistPanel';

/** The header, its notifications and the settings and setup surfaces, all inside the app's settings scope. */
function AppHeaderFeature() {
  return (
    <>
      <AppHeaderView />
      <AppNotificationsView />
      <BridgeScreen />
      <SetupCompleteScreen />
      <AppSettingsView />
    </>
  );
}

/**
 * The drawing tools as a whole: the rail of every registered tool, and the keyboard bindings the plugins
 * declare, both activating a tool the one way the chart and the app agree on.
 */
function DrawingToolsView() {
  const { activeChartToolId } = useChartDrawing();
  const activateTool = useActivateChartTool();

  // The plugin whose declared binding the pressed keys make becomes the active tool, the same way picking it
  // from the rail does; whether Shift is part of the chord is the binding's to name. Nothing is claimed while a
  // field is being typed in, so the chart's keys never eat a letter meant for an input.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (offersTextEditing(event.target)) {
        return;
      }
      const plugin = CHART_TOOL_PLUGINS.find(
        (candidate) => candidate.shortcut !== undefined && isToolShortcut(event, candidate.shortcut),
      );
      if (plugin === undefined) {
        return;
      }
      event.preventDefault();
      activateTool(plugin.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activateTool]);

  return <DrawingToolRail activeChartToolId={activeChartToolId} onPick={activateTool} />;
}

/**
 * Keeps the macOS pointer in sight after every key the app handles. Handlers sit on the chart host, the document
 * and the window, so this one listener covers them all; it renders nothing and sits inside the settings scope to
 * read the platform.
 */
function MousePointerKeeper() {
  useKeepMousePointerShown();
  return null;
}

/**
 * Settings state for everything that reads it: the header, its dialog, the notifications and the chart's
 * reconnect loader. Its selectors are primitives, so a settings change reaches only the components asking.
 */
function AppSettingsScope({ children }: { children: ReactNode }) {
  const tauriAvailable = useTauriAvailable();
  return <AppSettingsProvider tauriAvailable={tauriAvailable}>{children}</AppSettingsProvider>;
}

/** The object tree drawer; the panel mounts only while it is open. */
function ObjectTreeDrawer() {
  const open = useSideDrawerOpen('objectTree');
  return (
    <SideDrawer drawer="objectTree" className="object-tree-drawer" label="Object tree">
      {open && <ObjectTreePanel />}
    </SideDrawer>
  );
}

/** The watchlist drawer; the panel mounts only while it is open. */
function WatchlistDrawer() {
  const open = useSideDrawerOpen('watchlist');
  return (
    <SideDrawer drawer="watchlist" className="watchlist-drawer" label="Watchlist">
      {open && <WatchlistPanel />}
    </SideDrawer>
  );
}

function OrderTicketPanel() {
  const panelOpen = useSideDrawerOpen('tradePanel');
  const [hasOpened, setHasOpened] = useState(panelOpen);

  if (panelOpen && !hasOpened) {
    setHasOpened(true);
  }

  return (
    <SideDrawer drawer="tradePanel" className="trade-panel">
      {hasOpened && (
        <>
          <OrderTicketView />
          <AccountSummary />
          <PortfolioView />
        </>
      )}
    </SideDrawer>
  );
}

/**
 * The settings effects of every open chart, each inside its own chart's scope and after the app's shared
 * surfaces, so they still run once per chart and after the lifecycle has run.
 */
function OpenChartSettingsEffects() {
  const charts = useAllLiveCharts();
  return (
    <>
      {charts.map((chart) => (
        <OpenChartScope key={chart.key} chart={chart}>
          <ChartSettingsEffects record={chart.settings} />
        </OpenChartScope>
      ))}
    </>
  );
}

export function AppWorkspaceView() {
  return (
    <SharedBridgeProvider>
      <DrawingToolSettingsProvider>
        <OpenChartsProvider>
          <ActiveChartScope>
            <AppSettingsScope>
              <MousePointerKeeper />
              <SymbolSearchProvider>
                {/* The bar of saved chart groups, above the header and inside the search it opens. */}
                <ChartTabBar />
                <AppHeaderFeature />
                <SymbolSearchView />
                <DrawingToolsView />
                <SideDrawerStrip />
                <ExecutionProvider>
                  <main className="dashboard">
                    {/* One settings dialog each for the chart's drawings and its indicators, shared the same way. */}
                    <DrawingSettingsProvider>
                      <IndicatorSettingsProvider>
                        <IndicatorActionsMenuProvider>
                          <ChartWorkspaceView />
                          <WatchlistDrawer />
                          <ObjectTreeDrawer />
                        </IndicatorActionsMenuProvider>
                      </IndicatorSettingsProvider>
                    </DrawingSettingsProvider>
                    <OrderTicketProvider>
                      <OrderTicketPanel />
                      <OpenChartLifecycles />
                      <AppLifecycle />
                      <AccountSwitchGuard />
                      <SymbolChangeTicketReset />
                    </OrderTicketProvider>
                  </main>
                </ExecutionProvider>
              </SymbolSearchProvider>
            </AppSettingsScope>
            <OpenChartSettingsEffects />
          </ActiveChartScope>
        </OpenChartsProvider>
      </DrawingToolSettingsProvider>
    </SharedBridgeProvider>
  );
}
