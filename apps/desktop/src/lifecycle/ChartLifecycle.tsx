import { useCallback, useEffect } from 'react';
import { useStore } from 'zustand';
import { useBridgeSessionHandles, type BridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import {
  useBridgeAccount,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useBridgePortfolio,
  useBridgeQuote,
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

/** The one chart a chart-lifecycle child runs for: its renderer's workspace and its bridge session. */
interface ChartLifecycleScope {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
}

/**
 * A chart's overlay stream, and whether this chart is the one the shared draft belongs to — answered from
 * the open charts store when the effect runs, never from a rendered value.
 */
type ChartPositionOverlayProps = ChartLifecycleScope & { isActiveChart: () => boolean };

/**
 * The effects every open chart runs for itself, in the order its renderer needs them: the chart is built
 * before anything reaches it, and each reset touches only what belongs to that chart. The draft, its
 * staged widget and everything else the one ticket shows stay with the window's shared lifecycle.
 */
export function ChartLifecycle({ chart }: { chart: OpenChart }) {
  const workspace = useChartWorkspaceRuntime();
  const session = useBridgeSessionHandles();
  const isActiveChartKey = useIsActiveChart();
  const chartKey = chart.key;
  const isActiveChart = useCallback(() => isActiveChartKey(chartKey), [chartKey, isActiveChartKey]);
  return (
    <>
      <SavedBarsWriter workspace={workspace} session={session} />
      <ChartInitialization workspace={workspace} session={session} />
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
 * Saves this chart's bars for the cache. It stands before ChartInitialization because layout cleanups run in
 * tree order, so its cleanup still finds the bars before the renderer is destroyed.
 */
function SavedBarsWriter({ workspace, session }: ChartLifecycleScope) {
  useSavedBarsWriter(workspace, session);
  return null;
}

/** Builds this chart's renderer and answers the Escape key that cancels its drawing tool. */
function ChartInitialization({ workspace, session }: ChartLifecycleScope) {
  const { mounted: mountedRef, setChartError, currentSymbol, stores, marketData } = session;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, [mountedRef]);
  useChartWorkspaceInitEffects(workspace, { setChartError, currentSymbol, stores, marketData });
  return null;
}

/**
 * Keeps this chart's position and pending-order overlays in step with the bridge snapshot. Only the
 * active chart may finish the draft's swap: the pending flag and the staged widget are one per window.
 */
function ChartPositionOverlayStream({ workspace, session, isActiveChart }: ChartPositionOverlayProps) {
  const { snapshot, instrument } = useBridgeMarketSelector((m) => ({
    snapshot: m.snapshot,
    instrument: m.instrument,
  }));
  const account = useBridgeAccount();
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
    { ...session, snapshot, instrument, account, portfolio, quotePrecision },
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

/** Everything this chart's renderer shows of the settings, the connection and the symbol on screen. */
function ChartMarketEffects({ workspace, session }: ChartLifecycleScope) {
  const market = useBridgeMarketSelector((m) => ({
    snapshot: m.snapshot,
    latestCandle: m.latestCandle,
    instrument: m.instrument,
  }));
  const loadingTimeframe = useStore(session.stores.market, (m) => m.loadingTimeframe);
  const status = useBridgeConnectionSelector((c) => c.status);
  const quote = useBridgeQuote();
  const savedBarsShown = useSavedBarsShown();
  useChartWorkspaceChartEffects(workspace, {
    ...session,
    ...market,
    loadingTimeframe,
    status,
    quote,
    savedBarsShown,
  });
  return null;
}

/** What this chart drops when the bridge disconnects, or when its symbol or timeframe moves. */
function ChartResetEffects({ workspace, session }: ChartLifecycleScope) {
  const snapshot = useBridgeMarketSelector((m) => m.snapshot);
  const status = useBridgeConnectionSelector((c) => c.status);
  useChartWorkspaceResetEffects(workspace, { ...session, snapshot, status });
  return null;
}

/** The bridge replies this chart's history and indicator transports read. */
function ChartBridgeEffects({ workspace, session }: ChartLifecycleScope) {
  const { chart, adapterRef, chartBridge } = workspace;
  useChartBridgeEffects(session, { chart, adapterRef, chartBridge, startup: session.startup });
  return null;
}

/** Saves this chart's own selection, so several open charts never overwrite each other's. */
function ChartSelectionKeeper({ session }: { session: BridgeSessionHandles }) {
  const snapshot = useBridgeMarketSelector((m) => m.snapshot);
  const symbolLoading = useBridgeMarketSelector((m) => m.symbolLoading);
  const historyWaitStartedAtMs = useStore(session.stores.market, (state) => state.historyWaitStartedAtMs);
  const status = useBridgeConnectionSelector((c) => c.status);
  const account = useBridgeAccount();
  // A pick or a history wait still waiting for its snapshot leaves the previous window on screen.
  const pending = symbolLoading || historyWaitStartedAtMs !== undefined;
  useLastChartSelectionEffects(session.selection, { ...snapshot, pending }, status, account);
  return null;
}

/** The chart's orders and drawings, driven by its pointer and by the one shared ticket. */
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

/** The actions this chart's pressed overlays dispatch, kept fresh for its once-built renderer. */
function ChartExecutionPort({ workspace }: { workspace: ChartWorkspaceState }) {
  const execution = useExecutionActions();
  const dispatchEnabled = useExecutionDispatchEnabled();
  const instrument = useBridgeMarketSelector((m) => m.instrument);
  useChartWorkspaceExecutionPortEffect(workspace, { instrument }, execution, dispatchEnabled);
  return null;
}
