import { useBridgeChartState, useSavedBarsShown } from '../bridge/bridgeSelectors';
import { useBridgeRefusal } from '../bridge/useBridgeRefusal';
import { useChartLoadWait } from '../bridge/useChartCannotBeDrawn';
import { useChartResources } from './ChartWorkspaceProvider';
import type { ReactNode } from 'react';
import { useErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { LoadingMessage } from '../../shared/ui/loading/LoadingMessage';
import { HistoryWaitNotice } from './historyWait/HistoryWaitNotice';
import { OlderBarsProgress } from './olderBars/OlderBarsProgress';
import { SavedBarsCover } from './savedBars/SavedBarsCover';
import { useBridgeReconnectWait } from '../settings/setup/useBridgeReconnectWait';
import { useLoadingStageText } from '../bridge/useLoadingStage';
import { useChartContextMenu } from './contextMenu/useChartContextMenu';
import { useScalesAndLinesMenu } from './scalesAndLinesMenu/useScalesAndLinesMenu';
import type { WaitCopy } from '../settings/setup/BridgeAwaitingScreen';

/** The frame's own copy of the bridge's reconnect, which no full-window screen says: the words a pane says
 * unless it is given its own. */
const RECONNECTING: WaitCopy = {
  title: 'Reconnecting to MetaTrader 5…',
  hint: 'The chart updates as soon as the EA reconnects.',
};

/** The title the full-window loading screen says, so a pane that says its own load says the same words. */
const LOADING_TITLE = 'Loading market data';

/** The frame the chart draws in. It renders inside the settings host because its menu offers the settings dialog. */
function ChartFrame({
  waiting,
  historyNotice,
  hidden = false,
  onCloseChart,
  children,
}: {
  /** The message the frame says over its veil: unset draws no veil, null draws the veil with no words on it. */
  waiting?: WaitCopy | null;
  /** Whether this frame reports a slow chart load: the full-window screen reports it instead while it says the
   * chart's own wait, so exactly one live region reports the load at a time. */
  historyNotice: boolean;
  /** True while this chart belongs to a cached hidden tab behind the active tab. */
  hidden?: boolean;
  /** Removes this pane from a multi-chart layout; absent on a lone chart or hidden tab. */
  onCloseChart?: () => void;
  children?: ReactNode;
}) {
  const { chartHost } = useChartResources();
  const savedBarsShown = useSavedBarsShown();
  const hostClassName = savedBarsShown ? 'chart-host chart-host-saved-bars' : 'chart-host';
  const { onContextMenu, menu } = useChartContextMenu(onCloseChart);
  const scalesAndLinesMenu = useScalesAndLinesMenu();

  return (
    <div className="chart-frame" onContextMenu={onContextMenu}>
      {/* Saved bars are a picture: the host stays out of the keyboard's reach until live data lands. */}
      <div
        ref={chartHost}
        className={hostClassName}
        aria-label={hidden ? undefined : 'Market chart'}
        tabIndex={hidden ? -1 : 0}
        inert={savedBarsShown || hidden}
      />
      <SavedBarsCover />
      <OlderBarsProgress />
      {children}
      {menu}
      {scalesAndLinesMenu}
      {waiting !== undefined && <div className="chart-overlay" />}
      {/* Centred on the window for one chart, and on its own pane inside a grid of several (chart-grid.css). */}
      <div className="viewport-center-layer">
        {waiting && <LoadingMessage title={waiting.title} hint={waiting.hint} />}
        {historyNotice && <HistoryWaitNotice />}
      </div>
    </div>
  );
}

/**
 * `children` are DOM overlays hung over the canvas (positioned against the chart frame). `reconnectCopy` is what
 * the frame says while the bridge reconnects: the chart's own words unless a pane gives other ones, and null for
 * a pane that draws its veil alone, so a grid of panes says the reconnect once.
 */
export function ChartCanvas({
  children,
  reconnectCopy,
  hidden = false,
  onCloseChart,
}: {
  children?: ReactNode;
  reconnectCopy?: WaitCopy | null;
  hidden?: boolean;
  onCloseChart?: () => void;
}) {
  const { chartError } = useBridgeChartState();
  const refusal = useBridgeRefusal();
  const { loading: loadingMarketData, saidByPane } = useChartLoadWait();
  const loadingStage = useLoadingStageText();
  const { loaderShown: reconnecting } = useBridgeReconnectWait();
  const reconnectWords = reconnectCopy === undefined ? RECONNECTING : reconnectCopy;
  // Loading market data wins over reconnecting, so one message is ever on screen: the screen says it while it waits.
  const reconnectingCopy = reconnecting && !loadingMarketData ? reconnectWords : undefined;
  // A pane says its own load only while the full-window screens say nothing of it, so one place says it at a time.
  const paneCopy = saidByPane ? { title: LOADING_TITLE, hint: loadingStage } : undefined;
  // A chart error while the bridge reports a refusal is that refusal's consequence: its own notice explains it.
  useErrorNotification(refusal === undefined && !hidden ? chartError : undefined);

  return (
    <ChartFrame
      waiting={paneCopy ?? reconnectingCopy}
      historyNotice={!loadingMarketData || saidByPane}
      hidden={hidden}
      onCloseChart={onCloseChart}
    >
      {children}
    </ChartFrame>
  );
}
