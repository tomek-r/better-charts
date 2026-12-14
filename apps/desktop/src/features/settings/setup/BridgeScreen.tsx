import { Suspense, lazy } from 'react';
import { BridgeAwaitingScreen, useAwaitingBridgeData } from './BridgeAwaitingScreen';
import type { WaitCopy } from './BridgeAwaitingScreen';
import { BridgeNotices } from './BridgeNotices';
import { useChartCannotBeDrawn, useChartLoadingMarketData } from '../../bridge/useChartCannotBeDrawn';
import { HistoryWaitNotice } from '../../chart/historyWait/HistoryWaitNotice';
import {
  useBlurHeldWhileGuideFinishes,
  useReportBlurredScreen,
  useSetupCompleted,
  useStandaloneGuideOpen,
} from '../AppSettingsProvider';

/** The bridge's own wait: a completed setup that MetaTrader 5 has not sent its data to yet. */
const AWAITING_MT5_COPY: WaitCopy = {
  title: 'Waiting for MetaTrader 5',
  hint: 'The chart appears as soon as MetaTrader 5 sends its data.',
};

/** The chart's own wait: a pick or restore in flight, or a connected bridge whose first candles are on their way. */
const LOADING_MARKET_DATA_COPY: WaitCopy = {
  title: 'Loading market data',
  hint: 'Loading the chart from MetaTrader 5.',
};

const BridgeSetupScreenChunk = lazy(() =>
  import('./BridgeSetupScreen').then((module) => ({ default: module.BridgeSetupScreen })),
);

/**
 * The first-run setup screen, loaded on first use: devices that finished the setup never mount it,
 * so they never load its chunk. Until it arrives, the plain blurred backdrop of the screen itself
 * stands in, so a first launch never flashes the bare workspace.
 */
function LazyBridgeSetupScreen() {
  return (
    <Suspense fallback={<div className="bridge-screen" aria-hidden="true" />}>
      <BridgeSetupScreenChunk />
    </Suspense>
  );
}

/**
 * The chart's own wait, which only the full-window screen says: the chart frame draws no copy of it, so it has to
 * cover the window wherever the setup left it uncovered — on a device past its setup, and on one that never
 * finished. It answers with the one copy constant, so a repeated render asks for no change of words.
 */
function useChartLoadingCopy(): WaitCopy | undefined {
  const loadingMarketData = useChartLoadingMarketData();
  return loadingMarketData ? LOADING_MARKET_DATA_COPY : undefined;
}

/**
 * The chart's own wait alone: the first-run screen says why nothing can be drawn, and this says the chart is
 * loading once something can be. The screen says the chart's own wait, so it carries the notice that reports the
 * load running slow: the blur would hide the chart frame's copy of it.
 */
function ChartLoadingScreen() {
  const copy = useChartLoadingCopy();
  return <BridgeAwaitingScreen copy={copy}>{copy !== undefined && <HistoryWaitNotice />}</BridgeAwaitingScreen>;
}

/** The first-run setup screen, reporting the blur it puts on the window for as long as it stands. */
function FirstRunSetupScreen() {
  useReportBlurredScreen(true);
  return <LazyBridgeSetupScreen />;
}

/**
 * A device that has not finished its setup: the first-run setup screen while nothing can be drawn yet, the chart's
 * own loading screen once the bridge is connected, and the bottom-right notices beside either. The setup screen
 * covers the long wait itself, so the notices never time it; a refusal or a lost bridge is theirs, exactly as on a
 * device past its setup. Its own primitive subscriptions keep it out of every heartbeat and candle tick, and the
 * setup screen's chunk loads only while the screen shows, never over a chart.
 */
function FirstRunBridge() {
  const noChartToDraw = useChartCannotBeDrawn();
  // The guide stands on its own exactly when no App settings dialog sits beneath it: the screen
  // then holds on a moment longer, so the blur never lifts before the finished screen takes over.
  const standaloneGuideOpen = useStandaloneGuideOpen();
  const blurHeldWhileGuideFinishes = useBlurHeldWhileGuideFinishes();
  const setupScreenShown = noChartToDraw || standaloneGuideOpen || blurHeldWhileGuideFinishes;
  return (
    <>
      <BridgeNotices waitingTooLong={false} />
      {/* One screen at a time: the setup screen first, then — whatever stage this device's setup reached — the
          window waits out the chart it cannot say anything about. */}
      {setupScreenShown ? <FirstRunSetupScreen /> : <ChartLoadingScreen />}
    </>
  );
}

/**
 * A completed setup's two surfaces: the blurred screen, saying whichever wait holds the window, and the notices
 * that outlive it. They share one measurement of the bridge's wait, so its 15 s limit is never timed twice.
 */
function CompletedSetupBridge() {
  const { screenShown, waitingTooLong } = useAwaitingBridgeData();
  const blurHeldWhileGuideFinishes = useBlurHeldWhileGuideFinishes();
  const loadingCopy = useChartLoadingCopy();
  // The bridge's wait comes first, and its limit is the only one that retires the screen early: a slow chart load
  // is the history-wait notice's to report, over the screen, so the loading copy holds it as long as the load
  // lasts. Both copies go through the one screen, so the swap between them never remounts it.
  const awaitingBridge = screenShown || blurHeldWhileGuideFinishes;
  // The screen says the chart's own wait once the bridge's wait no longer holds it, so it carries the notice then.
  const chartWaitOnScreen = !awaitingBridge && loadingCopy !== undefined;
  return (
    <>
      <BridgeNotices waitingTooLong={waitingTooLong} />
      <BridgeAwaitingScreen copy={awaitingBridge ? AWAITING_MT5_COPY : loadingCopy}>
        {chartWaitOnScreen && <HistoryWaitNotice />}
      </BridgeAwaitingScreen>
    </>
  );
}

/**
 * The one blurred screen a device has, and the notices that report its bridge: a first-run device shows its setup
 * screen until that setup is completed here, and from then on only ever waits — for MetaTrader 5 to send its data,
 * or for a chart to load its own, which covers the window at either stage. Either way the same notices stand at the
 * bottom right, because a refusal is as real before the setup is finished as after it.
 */
export function BridgeScreen() {
  const setupCompleted = useSetupCompleted();
  if (!setupCompleted) {
    return <FirstRunBridge />;
  }
  return <CompletedSetupBridge />;
}
