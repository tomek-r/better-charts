import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { createBridgeSession, type BridgeActions, type BridgeSession, type BridgeSessionState } from './bridgeSession';
import type { BridgeSessionStores } from './bridgeSessionStores';
import type { BridgeStartup } from './bridgeStartup';
import { useSharedBridge } from './SharedBridgeProvider';

export type BridgeRuntimeInjection = Pick<
  BridgeSessionState,
  | 'stores'
  | 'marketData'
  | 'selection'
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
  | 'preloadedSavedBarsRef'
  | 'historyWaitSetters'
> & { actions: BridgeActions; startup: BridgeStartup };
const RuntimeContext = createContext<BridgeRuntimeInjection | null>(null);

/** Injects one chart's bridge session so every hook below it reads that session alone. */
export function BridgeSessionScope({ session, children }: { session: BridgeSession; children: ReactNode }) {
  return <RuntimeContext value={session}>{children}</RuntimeContext>;
}

/** Creates one bridge session for its lifetime and injects it into the chart below. */
export function BridgeSessionProvider({ children }: { children: ReactNode }) {
  const shared = useSharedBridge();
  const resources = useChartResources();
  const [session] = useState(() => createBridgeSession({ shared, workspace: resources }));
  return <BridgeSessionScope session={session}>{children}</BridgeSessionScope>;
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
