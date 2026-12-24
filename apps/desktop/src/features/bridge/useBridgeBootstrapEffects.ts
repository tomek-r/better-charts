// Owns one bootstrap/listener lifetime at its AppLifecycle slot; startup,
// event registration and cleanup stay coordinated here.
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type {
  BridgeStatus,
  AccountSnapshot,
  BrokerSymbol,
  OrderCheckError,
  OrderCheckResult,
  PortfolioSnapshot,
  QuoteSnapshot,
  RiskPreview,
  RiskPreviewError,
  SelectionFallback,
} from '../../shared/bridge/types';
import type { BridgeSessionHandles } from './BridgeSessionProvider';
import type { AccountRefs, PayloadEvent } from './bridgeEventTypes';
import type { BridgeTicketResponsePort } from './bridgeTicketResponseHandlers';
import { applyInitialBridgeState } from './applyInitialBridgeState';
import { createBridgeSessionHandlers } from './bridgeSessionHandlers';
import { createBridgeTicketResponseHandlers } from './bridgeTicketResponseHandlers';
import { fetchInitialBridgeState } from './fetchInitialBridgeState';
import { createSavedWindowRestore, createSavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
import {
  createBridgeMarketRuntime,
  type BridgeEffectRun,
  type BridgeMarketResources,
} from './market/bridgeMarketRuntime';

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

export function useBridgeBootstrapEffects(
  session: BridgeSessionHandles,
  {
    chart,
    adapterRef,
    chartBridge,
    accountLoginRef,
    brokerServerRef,
    ticket,
  }: BridgeMarketResources &
    AccountRefs & {
      ticket: BridgeTicketResponsePort;
    },
): void {
  useEffect(() => {
    const resources = { chart, adapterRef, chartBridge };
    const run: BridgeEffectRun = { disposed: false, bridgeState: 'disconnected' };
    const subscriptions = new SubscriptionScope();
    let runtimeAvailable = false;
    const restoreState = createSavedWindowRestoreState();
    const restore = createSavedWindowRestore(run, session, resources, restoreState);
    const marketRuntime = createBridgeMarketRuntime(run, session, resources, session.tickBarsRef, restore);
    const ticketHandlers = createBridgeTicketResponseHandlers(run, session.currentSymbol, ticket, {
      accountLoginRef,
      brokerServerRef,
    });
    const sessionHandlers = createBridgeSessionHandlers({
      run,
      session,
      resources,
      accountRefs: { accountLoginRef, brokerServerRef },
      marketRuntime,
      restore,
      restoreState,
    });
    let initialStateApplied = false;
    const eventsBeforeInitialState: Array<() => void> = [];
    /** Holds an event that lands before the first state is on screen, so it is handled after that state, in order. */
    const afterInitialState =
      <Payload>(handle: (event: PayloadEvent<Payload>) => void) =>
      (event: PayloadEvent<Payload>): void => {
        if (initialStateApplied) {
          handle(event);
          return;
        }
        eventsBeforeInitialState.push(() => handle(event));
      };
    /**
     * Registers one chart event the market runtime handles, held until the first state is on screen. The
     * bridge hands its listener the payload alone, so the handler reads it off the event shape it names.
     */
    const onChartEvent = <Payload>(eventName: string, handle: (event: PayloadEvent<Payload>) => void) => {
      const heldUntilState = afterInitialState(handle);
      return chartBridge.listen<Payload>(eventName, (payload) => heldUntilState({ payload }));
    };
    const handleHeldEvents = (): void => {
      initialStateApplied = true;
      for (const handleEvent of eventsBeforeInitialState.splice(0)) {
        handleEvent();
      }
    };
    const start = async () => {
      // Capture the adapter before any await: once this run is disposed the ref
      // may already point at the NEXT mount's adapter, which we must not touch.
      const adapter = adapterRef.current;
      try {
        // The EA sends an unchanged account snapshot only once, so the listeners are ready before the state is read.
        const registration = subscriptions.register([
          listen<BridgeStatus>('bridge-status', afterInitialState(sessionHandlers.onBridgeStatus)),
          onChartEvent('market-snapshot', marketRuntime.onMarketSnapshot),
          onChartEvent('history-page', marketRuntime.onHistoryPage),
          onChartEvent('history-unavailable', marketRuntime.onHistoryUnavailable),
          listen<SelectionFallback>('selection-fallback', afterInitialState(marketRuntime.onSelectionFallback)),
          ...marketRuntime.forwardMarketDataEvents(),
          listen<BrokerSymbol>('symbol-info', afterInitialState(marketRuntime.onSymbolInfo)),
          listen<QuoteSnapshot>('quote-update', afterInitialState(marketRuntime.onQuoteUpdate)),
          listen<AccountSnapshot>('account-snapshot', afterInitialState(sessionHandlers.onAccountSnapshot)),
          listen<PortfolioSnapshot>('portfolio-snapshot', afterInitialState(sessionHandlers.onPortfolioSnapshot)),
          listen<RiskPreview>('risk-preview', afterInitialState(ticketHandlers.onRiskPreview)),
          listen<RiskPreviewError>('risk-preview-error', afterInitialState(ticketHandlers.onRiskPreviewError)),
          listen<OrderCheckResult>('order-check-result', afterInitialState(ticketHandlers.onOrderCheckResult)),
          listen<OrderCheckError>('order-check-error', afterInitialState(ticketHandlers.onOrderCheckError)),
          // Coalesce same-bar ticks before paint; retain every distinct new bar.
          onChartEvent('bar-update', marketRuntime.onBarUpdate),
        ]);
        await Promise.allSettled([registration]);
        const initial = await fetchInitialBridgeState();
        if (run.disposed) {
          return;
        }
        runtimeAvailable = true;
        const { shownWindow, account } = applyInitialBridgeState(
          {
            run,
            session,
            resources,
            restoreState,
            rememberBridgeIdentity: sessionHandlers.rememberBridgeIdentity,
          },
          adapter,
          initial,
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
          handleHeldEvents();
          await restore.openStartWindow(adapter, {
            shownWindow,
            account,
            supportedTimeframes: initial.status.supportedTimeframes,
          });
        } else {
          handleHeldEvents();
        }
      } catch {
        if (!run.disposed) {
          session.setTauriAvailable(runtimeAvailable);
          session.setStatus({
            state: 'disconnected',
            message: runtimeAvailable
              ? 'Bridge event listeners could not be initialized.'
              : 'Tauri runtime unavailable. Run this screen through the desktop shell to connect.',
          });
        }
      }
    };
    void start();
    return () => {
      run.disposed = true;
      restore.dispose();
      marketRuntime.cancelCandles();
      marketRuntime.cancelPrefetch();
      marketRuntime.disposeTickBars();
      subscriptions.dispose();
    };
    // The app-level listeners are the sole source for history and realtime chart updates.
  }, [session, ticket, accountLoginRef, brokerServerRef, chart, adapterRef, chartBridge]);
}
