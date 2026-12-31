import { useCallback, useEffect } from 'react';
import { useStore } from 'zustand';
import { useBridgeSessionHandles, type BridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import {
  useBridgeAccountCurrency,
  useBridgeAccountIdentity,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useBridgePortfolio,
  useBridgeQuoteSelector,
  useSavedBarsShown,
} from '../features/bridge/bridgeSelectors';
import { useBridgeStreamEffects } from '../features/bridge/useBridgeStreamEffects';
import { useChartBridgeEffects } from '../features/bridge/useChartBridgeEffects';
import { useSavedBarsWriter } from '../features/bridge/savedBars/useSavedBarsWriter';
import { useLastChartSelectionEffects } from '../features/bridge/lastChartSelection/useLastChartSelectionEffects';
import { useChartWorkspaceRuntime } from '../features/chart/ChartWorkspaceProvider';
import { useChartWorkspacePointerEffects } from '../features/chart/pointer/useChartWorkspacePointerEffects';
import type { ChartWorkspaceState } from '../features/chart/workspace/useChartWorkspace';
import { useChartWorkspaceExecutionPortEffect } from '../features/chart/workspace/useChartWorkspaceMirrorEffects';
import {
  useChartWorkspaceChartEffects,
  useChartWorkspaceInitEffects,
  useChartWorkspaceResetEffects,
} from '../features/chart/workspace/useChartWorkspaceEffects';
import { useExecutionActions, useExecutionDispatchEnabled } from '../features/execution/ExecutionProvider';
import { useIsActiveChart } from '../features/open-charts/OpenChartsProvider';
import type { OpenChart } from '../features/open-charts/openChart';
import { useOrderTicketStores } from '../features/order-ticket/draft/orderTicketContext';
import {
  useOrderTicketChartActions,
  useOrderTicketChartControls,
} from '../features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import { usePartialCloseAvailable } from '../features/partial-close/usePartialCloseAvailable';
import { quoteDigits } from '../shared/format';

interface ChartLifecycleScope {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  hidden?: boolean;
}

/**
 * The effects every open chart runs for itself, in the order its renderer needs: the chart is built before
 * anything reaches it, and a reset touches only what belongs to that chart. The draft, its staged widget
 * and the rest of the one ticket stay with the window's shared lifecycle.
 */
export function ChartLifecycle({ chart, hidden = false }: { chart: OpenChart; hidden?: boolean }) {
  const workspace = useChartWorkspaceRuntime();
  const session = useBridgeSessionHandles();
  const isActiveChartKey = useIsActiveChart();
  const chartKey = chart.key;
  const isActiveChart = useCallback(() => isActiveChartKey(chartKey), [chartKey, isActiveChartKey]);
  return (
    <>
      <SavedBarsWriter workspace={workspace} session={session} hidden={hidden} />
      <ChartInitialization workspace={workspace} session={session} hidden={hidden} />
      <ChartPositionOverlayStream workspace={workspace} session={session} isActiveChart={isActiveChart} />
      <ChartMarketEffects workspace={workspace} session={session} />
      <ChartResetEffects workspace={workspace} session={session} />
      <ChartBridgeEffects workspace={workspace} session={session} />
      <ChartSelectionKeeper session={session} />
      <ChartPointerEffects workspace={workspace} />
      <ChartExecutionPort workspace={workspace} />
    </>
  );
}

/**
 * Layout cleanups run in tree order, so this stands before ChartInitialization and still finds the bars
 * before the renderer is destroyed.
 */
function SavedBarsWriter({ workspace, session, hidden = false }: ChartLifecycleScope) {
  useSavedBarsWriter(workspace, session, hidden);
  return null;
}

function ChartInitialization({ workspace, session, hidden = false }: ChartLifecycleScope) {
  const {
    mounted: mountedRef,
    setChartError,
    currentSymbol,
    stores,
    marketData,
    preloadedSavedBarsRef,
    setSavedBarsShown,
  } = session;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, [mountedRef]);
  useChartWorkspaceInitEffects(workspace, {
    setChartError,
    currentSymbol,
    stores,
    marketData,
    preloadedSavedBarsRef,
    setSavedBarsShown,
    hidden,
  });
  return null;
}

/** Only the active chart may finish the draft's swap: the pending flag and the staged widget are one per window. */
function ChartPositionOverlayStream({
  workspace,
  session,
  isActiveChart,
}: ChartLifecycleScope & { isActiveChart: () => boolean }) {
  const { snapshot, instrument } = useBridgeMarketSelector((market) => ({
    snapshot: market.snapshot,
    instrument: market.instrument,
  }));
  const accountCurrency = useBridgeAccountCurrency();
  const portfolio = useBridgePortfolio();
  const symbol = snapshot.symbol;
  // Known instrument digits settle the overlay's precision, so from then on a
  // quote tick can never change what this component renders.
  const instrumentDigits = instrument && instrument.symbol === symbol ? instrument.digits : undefined;
  const quotePrecision = useBridgeQuoteSelector((quote): number | undefined => {
    if (instrumentDigits !== undefined) {
      return undefined;
    }
    if (quote && quote.symbol === symbol && quote.bid !== undefined && quote.ask !== undefined) {
      return quoteDigits(quote.bid, quote.ask);
    }
    return undefined;
  });
  const partialCloseAvailable = usePartialCloseAvailable();
  const submitSwapPendingRef = useOrderTicketStores().coordination.submitSwapPendingRef;
  const { clearStagedWidget } = useOrderTicketChartActions();
  useBridgeStreamEffects(
    { ...session, snapshot, instrument, account: accountCurrency, portfolio, quotePrecision },
    {
      chart: workspace.chart,
      positionOverlayState: workspace.positionOverlayState,
      tradingSyncTick: workspace.tradingSyncTick,
      partialCloseAvailable,
      submitSwapPendingRef,
      clearStagedWidget,
      isActiveChart,
    },
  );
  return null;
}

/**
 * Live quotes and live bars reach the chart from the session's own stores, so these effects render for the
 * chart's selection alone and never on a tick.
 */
function ChartMarketEffects({ workspace, session }: ChartLifecycleScope) {
  const market = useBridgeMarketSelector((state) => ({
    snapshot: state.snapshot,
    instrument: state.instrument,
  }));
  const loadingTimeframe = useStore(session.stores.market, (state) => state.loadingTimeframe);
  const status = useBridgeConnectionSelector((connection) => connection.status);
  const savedBarsShown = useSavedBarsShown();
  useChartWorkspaceChartEffects(workspace, {
    ...session,
    ...market,
    loadingTimeframe,
    status,
    savedBarsShown,
  });
  return null;
}

function ChartResetEffects({ workspace, session }: ChartLifecycleScope) {
  const snapshot = useBridgeMarketSelector((market) => market.snapshot);
  const status = useBridgeConnectionSelector((connection) => connection.status);
  useChartWorkspaceResetEffects(workspace, { ...session, snapshot, status });
  return null;
}

function ChartBridgeEffects({ workspace, session }: ChartLifecycleScope) {
  const { chart, adapterRef, chartBridge } = workspace;
  useChartBridgeEffects(session, { chart, adapterRef, chartBridge, startup: session.startup });
  return null;
}

/** Saves this chart's own selection, so several open charts never overwrite each other's. */
function ChartSelectionKeeper({ session }: { session: BridgeSessionHandles }) {
  const snapshot = useBridgeMarketSelector((market) => market.snapshot);
  const symbolLoading = useBridgeMarketSelector((market) => market.symbolLoading);
  const historyWaitStartedAtMs = useStore(session.stores.market, (state) => state.historyWaitStartedAtMs);
  const status = useBridgeConnectionSelector((connection) => connection.status);
  const accountIdentity = useBridgeAccountIdentity();
  // A pick or a history wait still waiting for its snapshot leaves the previous window on screen.
  const pending = symbolLoading || historyWaitStartedAtMs !== undefined;
  useLastChartSelectionEffects(session.selection, { ...snapshot, pending }, status, accountIdentity);
  return null;
}

function ChartPointerEffects({ workspace }: { workspace: ChartWorkspaceState }) {
  const ticketActions = useOrderTicketChartActions();
  const ticketControls = useOrderTicketChartControls();
  useChartWorkspacePointerEffects(workspace, {
    unstageOrderDraft: ticketActions.unstageOrderDraft,
    toggleExit: ticketActions.toggleExit,
    ...ticketControls,
  });
  return null;
}

/** The renderer is built once, so these actions are pushed into it again whenever they change. */
function ChartExecutionPort({ workspace }: { workspace: ChartWorkspaceState }) {
  const execution = useExecutionActions();
  const dispatchEnabled = useExecutionDispatchEnabled();
  const instrument = useBridgeMarketSelector((market) => market.instrument);
  useChartWorkspaceExecutionPortEffect(workspace, { instrument }, execution, dispatchEnabled);
  return null;
}
