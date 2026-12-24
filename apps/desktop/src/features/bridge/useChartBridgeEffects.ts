// Owns one chart's bridge listener lifetime at its AppLifecycle slot; startup,
// event registration and cleanup stay coordinated here.
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  QuoteSnapshot,
  SelectionFallback,
} from '../../shared/bridge/types';
import type { BridgeSessionHandles } from './BridgeSessionProvider';
import { applyChartBridgeState } from './applyInitialBridgeState';
import type { PayloadEvent } from './bridgeEventTypes';
import { createChartSessionHandlers } from './bridgeSessionHandlers';
import type { BridgeStartup } from './bridgeStartup';
import { fetchChartBridgeState } from './fetchInitialBridgeState';
import { createHeldEvents } from './heldEvents';
import { createSavedWindowRestore, createSavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
import {
  createBridgeMarketRuntime,
  type BridgeEffectRun,
  type BridgeMarketResources,
} from './market/bridgeMarketRuntime';

/** The chart's own state as the bridge answers it, before the shared status and account are laid over it. */
type ChartBridgeState = Awaited<ReturnType<typeof fetchChartBridgeState>>;

/**
 * The chart reports a revealed gap; the market runtime owns the request and the
 * in-flight guard it needs. Cleared only if it is still the callback this effect
 * installed, so a remount cannot detach the new one.
 */
function installOlderHistoryRequest(
  chart: BridgeMarketResources['chart']['current'],
  requestOlderHistory: (beforeMs: number) => void,
  subscriptions: SubscriptionScope,
): void {
  if (!chart) {
    return;
  }
  chart.onOlderHistoryNeeded = requestOlderHistory;
  subscriptions.add(() => {
    if (chart.onOlderHistoryNeeded === requestOlderHistory) {
      chart.onOlderHistoryNeeded = undefined;
    }
  });
}

export function useChartBridgeEffects(
  session: BridgeSessionHandles,
  { chart, adapterRef, chartBridge, startup }: BridgeMarketResources & { startup: BridgeStartup },
): void {
  useEffect(() => {
    const resources = { chart, adapterRef, chartBridge };
    const run: BridgeEffectRun = { disposed: false, bridgeState: 'disconnected' };
    const subscriptions = new SubscriptionScope();
    const heldEvents = createHeldEvents();
    const restoreState = createSavedWindowRestoreState();
    const restore = createSavedWindowRestore(run, session, resources, restoreState);
    const marketRuntime = createBridgeMarketRuntime(run, session, resources, session.tickBarsRef, restore);
    const sessionHandlers = createChartSessionHandlers({
      run,
      session,
      resources,
      marketRuntime,
      restore,
      restoreState,
    });
    /**
     * Registers one chart event the market runtime handles, held until the first state is on screen. The
     * bridge hands its listener the payload alone, so the handler reads it off the event shape it names.
     */
    const onChartEvent = <Payload>(eventName: string, handle: (event: PayloadEvent<Payload>) => void) => {
      const heldUntilState = heldEvents.hold(handle);
      return chartBridge.listen<Payload>(eventName, (payload) => heldUntilState({ payload }));
    };
    // Capture the adapter before any await: once this run is disposed the ref
    // may already point at the NEXT mount's adapter, which we must not touch.
    const adapter = adapterRef.current;
    // The EA sends an unchanged account snapshot only once, so the listeners are ready before the state is read.
    const registration = subscriptions.register([
      listen<BridgeStatus>('bridge-status', heldEvents.hold(sessionHandlers.onBridgeStatus)),
      onChartEvent('market-snapshot', marketRuntime.onMarketSnapshot),
      onChartEvent('history-page', marketRuntime.onHistoryPage),
      onChartEvent('history-unavailable', marketRuntime.onHistoryUnavailable),
      listen<SelectionFallback>('selection-fallback', heldEvents.hold(marketRuntime.onSelectionFallback)),
      ...marketRuntime.forwardMarketDataEvents(),
      listen<BrokerSymbol>('symbol-info', heldEvents.hold(marketRuntime.onSymbolInfo)),
      listen<QuoteSnapshot>('quote-update', heldEvents.hold(marketRuntime.onQuoteUpdate)),
      listen<AccountSnapshot>('account-snapshot', heldEvents.hold(sessionHandlers.onAccountSnapshot)),
      // Coalesce same-bar ticks before paint; retain every distinct new bar.
      onChartEvent('bar-update', marketRuntime.onBarUpdate),
    ]);
    /** This chart's own state, read once its listeners had their answer, as a failed one still reads it. */
    const chartStateRead = Promise.allSettled([registration]).then(() => fetchChartBridgeState(chartBridge));

    /** Reports a failure of this chart's own start; a missing desktop runtime leaves that to the shared part. */
    const reportFailure = async () => {
      if (run.disposed) {
        return;
      }
      // Without the desktop runtime this chart's own reads fail too, so the shared part's message must stay.
      const sharedRuntimeAvailable = await startup.settled;
      if (sharedRuntimeAvailable && !run.disposed) {
        session.setStatus({ state: 'disconnected', message: 'Bridge event listeners could not be initialized.' });
      }
    };

    /** The rest of this chart's start: synchronous until its state is applied, so no render slips in between. */
    const applyStateAndContinue = async (fetchedChartState: ChartBridgeState) => {
      try {
        // A chart reads the shared stores only once their startup applied them, which handed this state over.
        if (run.disposed) {
          return;
        }
        const { stores } = session;
        const sharedStatus = stores.connection.getState().status;
        const { shownWindow, account } = applyChartBridgeState(
          { run, session, resources, restoreState, rememberBridgeIdentity: sessionHandlers.rememberBridgeIdentity },
          adapter,
          { ...fetchedChartState, status: sharedStatus, account: stores.account.getState().account },
        );
        // A failed registration still throws here, after the state is applied, so its message stays the same.
        await registration;
        // The scope releases late registrations after this run is disposed.
        if (run.disposed) {
          return;
        }
        if (adapter) {
          subscriptions.add(adapter.onError(marketRuntime.onAdapterHistoryError));
          installOlderHistoryRequest(chart.current, marketRuntime.requestOlderHistory, subscriptions);
          heldEvents.release();
          await restore.openStartWindow(adapter, {
            shownWindow,
            account,
            supportedTimeframes: sharedStatus.supportedTimeframes,
          });
        } else {
          heldEvents.release();
        }
      } catch {
        await reportFailure();
      }
    };

    // Joining here, before any await, lets the shared part settle with this chart's state already read.
    subscriptions.add(
      startup.join(chartStateRead, (fetchedChartState) => {
        void applyStateAndContinue(fetchedChartState);
      }),
    );
    void chartStateRead.catch(reportFailure);

    return () => {
      run.disposed = true;
      restore.dispose();
      marketRuntime.cancelCandles();
      marketRuntime.cancelPrefetch();
      marketRuntime.disposeTickBars();
      subscriptions.dispose();
    };
    // The chart's listeners are the sole source for history and realtime chart updates.
  }, [session, chart, adapterRef, chartBridge, startup]);
}
