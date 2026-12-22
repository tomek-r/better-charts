import { useBridgeConnectionSelector, useBridgeChartState } from '../bridge/bridgeSelectors';
import type { BridgeConnection } from '../bridge/bridgeSelectors';
import { useChartLoadingMarketData } from '../bridge/useChartCannotBeDrawn';
import { useBridgeRefusal } from '../bridge/useBridgeRefusal';
import { useChartResources } from './ChartWorkspaceProvider';
import { useEffect, type ReactNode } from 'react';
import { BridgeRefusal, bridgeRefusal } from '../../shared/bridge/bridgeRefusal';
import type { BridgeStatus } from '../../shared/bridge/types';
import type { WaitCopy } from '../settings/setup/BridgeAwaitingScreen';
import { useErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { offersTextEditing } from '../../shared/ui/textEditing/textEditingTarget';
import { LoadingMessage } from '../../shared/ui/loading/LoadingMessage';
import { HistoryWaitNotice } from './historyWait/HistoryWaitNotice';
import { OlderBarsProgress } from './olderBars/OlderBarsProgress';
import { useAppPlatform } from '../settings/AppSettingsProvider';
import { useBridgeReconnectWait } from '../settings/setup/useBridgeReconnectWait';
import { useChartContextMenu } from './contextMenu/useChartContextMenu';
import { useScalesAndLinesMenu } from './scalesAndLinesMenu/useScalesAndLinesMenu';
import { useScalesAndLinesShortcuts } from './scalesAndLinesMenu/useScalesAndLinesShortcuts';

/** A protocol error nothing else explains is the only thing worth a toast: the setup screen below covers a token
 * mismatch, an outdated component has its own notice, and a completed setup adds its fix to this same toast. */
function protocolErrorToNotify(status: BridgeStatus): string | undefined {
  if (bridgeRefusal(status) !== BridgeRefusal.Other) {
    return undefined;
  }
  return status.message;
}

/** The chart frame's view of the connection: one primitive, so a heartbeat that repeats it re-renders nothing. */
function selectProtocolError({ status }: BridgeConnection): string | undefined {
  return protocolErrorToNotify(status);
}

/** The frame's own copy: a chart loading its market data is the full-window screen's to say, never the frame's. */
const RECONNECTING: WaitCopy = {
  title: 'Reconnecting to MetaTrader 5…',
  hint: 'The chart updates as soon as the EA reconnects.',
};

const RESET_KEY_CODE = 'KeyR';

/** Option+R on macOS, Ctrl+R elsewhere (and while the platform is unknown); no other modifier may be held. */
function isResetViewShortcut(event: KeyboardEvent, macos: boolean): boolean {
  if (event.code !== RESET_KEY_CODE || event.shiftKey || event.metaKey) {
    return false;
  }
  return macos ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey;
}

/** The frame the chart draws in. It renders inside the settings host because its menu offers the settings dialog. */
function ChartFrame({
  loading,
  historyNotice,
  children,
}: {
  loading?: WaitCopy;
  /** Whether this frame reports a slow chart load: the full-window screen reports it instead while it says the
   * chart's own wait, so exactly one live region reports the load at a time. */
  historyNotice: boolean;
  children?: ReactNode;
}) {
  const { chartHost } = useChartResources();
  const { onContextMenu, menu } = useChartContextMenu();
  const scalesAndLinesMenu = useScalesAndLinesMenu();

  return (
    <div className="chart-frame" onContextMenu={onContextMenu}>
      <div ref={chartHost} className="chart-host" aria-label="Market chart" tabIndex={0} />
      <OlderBarsProgress />
      {children}
      {menu}
      {scalesAndLinesMenu}
      {loading && <div className="chart-overlay" />}
      {/* Centered on the window, not on the chart frame, so it reads the same with the trade panel open or closed. */}
      <div className="viewport-center-layer">
        {loading && <LoadingMessage title={loading.title} hint={loading.hint} />}
        {historyNotice && <HistoryWaitNotice />}
      </div>
    </div>
  );
}

/** `children` are DOM overlays hung over the canvas (positioned against the chart frame). */
export function ChartCanvas({ children }: { children?: ReactNode }) {
  const protocolError = useBridgeConnectionSelector(selectProtocolError);
  const refusal = useBridgeRefusal();
  const { chartError } = useBridgeChartState();
  const loadingMarketData = useChartLoadingMarketData();
  const { loaderShown: reconnecting } = useBridgeReconnectWait();
  // Loading market data wins over reconnecting, so one message is ever on screen: the screen says it while it waits.
  const reconnectingCopy = reconnecting && !loadingMarketData ? RECONNECTING : undefined;
  // A chart error while the bridge reports a refusal is that refusal's consequence: its own notice explains it.
  useErrorNotification(refusal === undefined ? chartError : undefined);
  useErrorNotification(protocolError);
  const { chart } = useChartResources();
  const macos = useAppPlatform() === 'macos';
  // Ctrl+R is the WebView's reload key, so a match is always consumed rather than reaching the WebView.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isResetViewShortcut(event, macos) || offersTextEditing(event.target)) {
        return;
      }
      event.preventDefault();
      chart.current?.resetChartView();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chart, macos]);
  useScalesAndLinesShortcuts();

  return (
    <ChartFrame loading={reconnectingCopy} historyNotice={!loadingMarketData}>
      {children}
    </ChartFrame>
  );
}
