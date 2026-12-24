import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { BrokerSymbol } from '../../shared/bridge/types';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { createBridgeSessionStores, type BridgeSessionStores } from './bridgeSessionStores';
import type { BridgeStartup } from './bridgeStartup';
import { createMarketDataConnection } from './marketDataPort';
import { useSharedBridge } from './SharedBridgeProvider';
import { useBridgeSession, type BridgeSessionState } from './useBridgeSession';

export interface BridgeActions {
  /** Selects an MT5 timeframe (a history window) or a tick interval (its bars read from ticks). */
  requestInterval: (code: string) => Promise<void>;
  chooseSymbol: (item: BrokerSymbol) => Promise<void>;
  /** Select a symbol by its NAME (portfolio rows carry no BrokerSymbol). */
  chooseSymbolByName: (symbol: string) => Promise<void>;
}

export type BridgeRuntimeInjection = Pick<
  BridgeSessionState,
  | 'stores'
  | 'marketData'
  | 'loadingTimeframeRef'
  | 'pendingMetadata'
  | 'targetSymbol'
  | 'currentSymbol'
  | 'latestCandleRef'
  | 'dataKeyRef'
  | 'mounted'
  | 'requestGeneration'
  | 'currentTimeframe'
  | 'requestedTickIntervalRef'
  | 'mt5TimeframeRef'
  | 'tickBarsRef'
  | 'chartPriceBasisRef'
  | 'historyWaitSetters'
> & { actions: BridgeActions; startup: BridgeStartup };
const RuntimeContext = createContext<BridgeRuntimeInjection | null>(null);

export function BridgeSessionProvider({ children }: { children: ReactNode }) {
  const { stores: sharedStores, startup } = useSharedBridge();
  const resources = useChartResources();
  const [stores] = useState(() => createBridgeSessionStores(sharedStores));
  const [marketData] = useState(() => createMarketDataConnection(resources.chartBridge));
  const session = useBridgeSession({
    stores,
    marketData,
    chart: resources.chart,
    adapterRef: resources.adapterRef,
  });
  const actions = useMemo<BridgeActions>(
    () => ({
      requestInterval: session.requestInterval,
      chooseSymbol: session.chooseSymbol,
      chooseSymbolByName: session.chooseSymbolByName,
    }),
    [session.requestInterval, session.chooseSymbol, session.chooseSymbolByName],
  );
  const runtime = useMemo<BridgeRuntimeInjection>(
    () => ({
      stores,
      marketData,
      startup,
      loadingTimeframeRef: session.loadingTimeframeRef,
      pendingMetadata: session.pendingMetadata,
      targetSymbol: session.targetSymbol,
      currentSymbol: session.currentSymbol,
      latestCandleRef: session.latestCandleRef,
      dataKeyRef: session.dataKeyRef,
      mounted: session.mounted,
      requestGeneration: session.requestGeneration,
      currentTimeframe: session.currentTimeframe,
      requestedTickIntervalRef: session.requestedTickIntervalRef,
      mt5TimeframeRef: session.mt5TimeframeRef,
      tickBarsRef: session.tickBarsRef,
      chartPriceBasisRef: session.chartPriceBasisRef,
      historyWaitSetters: session.historyWaitSetters,
      actions,
    }),
    [
      actions,
      session.loadingTimeframeRef,
      session.pendingMetadata,
      session.targetSymbol,
      session.currentSymbol,
      session.latestCandleRef,
      session.dataKeyRef,
      session.mounted,
      session.requestGeneration,
      session.currentTimeframe,
      session.requestedTickIntervalRef,
      session.mt5TimeframeRef,
      session.tickBarsRef,
      session.chartPriceBasisRef,
      session.historyWaitSetters,
      stores,
      marketData,
      startup,
    ],
  );

  return <RuntimeContext value={runtime}>{children}</RuntimeContext>;
}

function useRuntime(name: string): BridgeRuntimeInjection {
  return useRequiredContext(RuntimeContext, `${name} must be used inside BridgeSessionProvider.`);
}

/** The stores for a selector hook; `name` is the hook, so a misplaced call reports itself. */
export function useBridgeStoresOf(name: string): BridgeSessionStores {
  return useRuntime(name).stores;
}

/** Stable bridge domain stores for focused cross-domain selectors. */
export function useBridgeSessionStores(): BridgeSessionStores {
  return useBridgeStoresOf('useBridgeSessionStores');
}

/**
 * What an injected lifecycle effect may use: the runtime's stable refs and stores plus every
 * bridge store's write-only setters. Reading store state stays with the focused selectors.
 */
export type BridgeSessionHandles = BridgeRuntimeInjection &
  BridgeSessionStores['connection']['setters'] &
  BridgeSessionStores['market']['setters'] &
  BridgeSessionStores['quote']['setters'] &
  BridgeSessionStores['account']['setters'] &
  BridgeSessionStores['portfolio']['setters'];

/** The handles alone: memoized on the runtime, so a caller subscribes to no store at all. */
export function useBridgeSessionHandles(): BridgeSessionHandles {
  const runtime = useRuntime('useBridgeSessionHandles');
  return useMemo<BridgeSessionHandles>(
    () => ({
      ...runtime,
      ...runtime.stores.connection.setters,
      ...runtime.stores.market.setters,
      ...runtime.stores.quote.setters,
      ...runtime.stores.account.setters,
      ...runtime.stores.portfolio.setters,
    }),
    [runtime],
  );
}

/** Bridge lifecycle state without subscribing to quote changes. */
export type BridgeSessionLifecycleState = Omit<BridgeSessionState, 'quote'>;

export function useBridgeSessionLifecycleRuntime(): BridgeSessionLifecycleState {
  const runtime = useRuntime('useBridgeSessionLifecycleRuntime');
  const connection = useStore(runtime.stores.connection);
  const market = useStore(runtime.stores.market);
  const account = useStore(runtime.stores.account);
  const portfolio = useStore(runtime.stores.portfolio);
  return {
    ...runtime,
    ...connection,
    ...runtime.stores.connection.setters,
    ...market,
    ...runtime.stores.market.setters,
    ...runtime.stores.quote.setters,
    ...account,
    ...runtime.stores.account.setters,
    ...portfolio,
    ...runtime.stores.portfolio.setters,
  };
}

/** Full bridge state for ordered lifecycle effects and domain integration only. */
export function useBridgeSessionRuntime(): BridgeSessionState {
  const session = useBridgeSessionLifecycleRuntime();
  const quote = useStore(session.stores.quote, (state) => state.quote);
  return { ...session, quote };
}

export function useBridgeActions(): BridgeActions {
  return useRuntime('useBridgeActions').actions;
}
