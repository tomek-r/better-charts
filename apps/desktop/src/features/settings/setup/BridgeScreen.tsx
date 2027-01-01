import { Suspense, lazy } from 'react';
import { BridgeAwaitingScreen, useAwaitingBridgeData } from './BridgeAwaitingScreen';
import type { WaitCopy } from './BridgeAwaitingScreen';
import { BridgeNotices } from './BridgeNotices';
import { useMt5VersionCheckPending } from './useMt5VersionCheckPending';
import { useChartCannotBeDrawn, useEveryChartLoadingMarketData } from '../../bridge/useChartCannotBeDrawn';
import { useLoadingStageText } from '../../bridge/useLoadingStage';
import { HistoryWaitNotice } from '../../chart/historyWait/HistoryWaitNotice';
import {
  useBlurHeldWhileGuideFinishes,
  useMt5UpdateReason,
  useReportBlurredScreen,
  useSetupCompleted,
  useStandaloneGuideOpen,
} from '../AppSettingsProvider';

/** The title both waits say, which is also the screen's aria-label: it never changes while the screen stands. */
const LOADING_TITLE = 'Loading market data';

/** What the screen says while MetaTrader 5 must be updated before the app can be used. */
const MT5_UPDATE_COPY: WaitCopy = {
  title: 'MetaTrader 5 needs an update',
  hint: 'Install the new files to continue.',
  update: true,
};

/** The one wait copy: both waits share its title while its hint names the stage the app is in. */
function useLoadingCopy(): WaitCopy {
  const hint = useLoadingStageText();
  return { title: LOADING_TITLE, hint };
}

/** What the screen says: the update MetaTrader 5 needs before every other wait, else the wait holding the window. */
function waitingCopy(updateRequired: boolean, waiting: boolean, loadingCopy: WaitCopy): WaitCopy | undefined {
  if (updateRequired) {
    return MT5_UPDATE_COPY;
  }
  return waiting ? loadingCopy : undefined;
}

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
 * The wait of the charts the window still owes data, which the full-window screen says only while no open chart has
 * anything to draw: with one chart the frame draws no copy of it, so the screen has to cover the window wherever
 * the setup left it uncovered — on a device past its setup, and on one that never finished. It says that wait
 * alone: the first-run screen says why nothing can be drawn, and this says the charts are loading once something
 * can be. It carries the notice that reports the load running slow, which the blur would hide where the panes draw
 * it. Until the bridge accepts this device's MT5 files, it also says the launch's version-check wait, so a chart
 * the launch cannot trust yet stays covered.
 */
function ChartLoadingScreen({ versionCheckPending }: { versionCheckPending: boolean }) {
  const loadingMarketData = useEveryChartLoadingMarketData();
  const copy = useLoadingCopy();
  return (
    <BridgeAwaitingScreen copy={loadingMarketData || versionCheckPending ? copy : undefined}>
      {loadingMarketData && <HistoryWaitNotice />}
    </BridgeAwaitingScreen>
  );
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
 * setup screen's chunk loads only while the screen shows, never over a chart. An update MetaTrader 5 needs is not
 * one of its waits: BridgeScreen hands the window to the update screen for it. The chart's own loading screen also
 * says the launch's wait for the bridge's MT5 version check, so a chart the launch cannot trust yet stays covered.
 */
function FirstRunBridge({ versionCheckPending }: { versionCheckPending: boolean }) {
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
      {setupScreenShown ? <FirstRunSetupScreen /> : <ChartLoadingScreen versionCheckPending={versionCheckPending} />}
    </>
  );
}

/**
 * A completed setup's two surfaces: the blurred screen, saying whichever wait holds the window, and the notices
 * that outlive it. They share one measurement of the bridge's wait, so its 15 s limit is never timed twice. An
 * update MetaTrader 5 needs takes its blurred update screen here too, also for a device that has not finished its
 * setup: BridgeScreen hands it to this surface. It says the launch's wait for the bridge's MT5 version check too,
 * which keeps a chart the launch cannot trust yet covered.
 */
function CompletedSetupBridge({ versionCheckPending }: { versionCheckPending: boolean }) {
  const { screenShown, waitingTooLong } = useAwaitingBridgeData();
  const blurHeldWhileGuideFinishes = useBlurHeldWhileGuideFinishes();
  const loadingMarketData = useEveryChartLoadingMarketData();
  const loadingCopy = useLoadingCopy();
  const updateRequired = useMt5UpdateReason() !== undefined;
  // The bridge's wait comes first, and its limit is the only one that retires the screen early: a slow chart load
  // is the history-wait notice's to report, over the screen, so the loading copy holds it as long as the load lasts.
  const awaitingBridge = screenShown || blurHeldWhileGuideFinishes;
  // One copy for every wait: its title stays put and its hint names the stage the app is in, so the screen keeps
  // its words while the stage does not change. Once the bridge's wait no longer holds it, the chart's own wait
  // or the launch's version check is what keeps it up. An update MetaTrader 5 needs is said ahead of them all,
  // and holds the screen whatever the bridge's limit says.
  const copy = waitingCopy(updateRequired, awaitingBridge || versionCheckPending || loadingMarketData, loadingCopy);
  // The screen says the chart's own wait once the bridge's wait no longer holds it, so it carries the notice then
  // and only then: the version check's wait is not the chart's to report.
  const chartWaitOnScreen = !updateRequired && !awaitingBridge && !versionCheckPending && copy !== undefined;
  return (
    <>
      <BridgeNotices waitingTooLong={waitingTooLong} />
      <BridgeAwaitingScreen copy={copy}>{chartWaitOnScreen && <HistoryWaitNotice />}</BridgeAwaitingScreen>
    </>
  );
}

/**
 * The one blurred screen a device has, and the notices that report its bridge: a first-run device shows its setup
 * screen until that setup is completed here, and from then on only ever waits — for MetaTrader 5 to send its data,
 * or for a chart to load its own, which covers the window at either stage. Either way the same notices stand at the
 * bottom right, because a refusal is as real before the setup is finished as after it. An update MetaTrader 5 needs
 * decides the surface here, whatever setup the device finished: its blurred update screen says why ahead of every
 * wait, so a device that has not finished its setup shows it too. Until the bridge accepts this device's MT5 files,
 * the wait for that answer is measured here once and handed to both surfaces.
 */
export function BridgeScreen() {
  const setupCompleted = useSetupCompleted();
  const updateRequired = useMt5UpdateReason() !== undefined;
  const versionCheckPending = useMt5VersionCheckPending();
  if (!setupCompleted && !updateRequired) {
    return <FirstRunBridge versionCheckPending={versionCheckPending} />;
  }
  return <CompletedSetupBridge versionCheckPending={versionCheckPending} />;
}
