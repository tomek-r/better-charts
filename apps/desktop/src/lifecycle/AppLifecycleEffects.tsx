import { useCallback, useEffect } from 'react';
import { positiveTickSize } from '../shared/format';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { AccountRefs } from '../features/bridge/bridgeEventTypes';
import { useExecutionCommandEffects } from '../features/execution/useExecutionCommands';
import type { ExecutionCommandActions } from '../features/execution/useExecutionCommands';
import { useExecutionDispatchEnabled, type ExecutionProviderActions } from '../features/execution/ExecutionProvider';
import { useBridgeStreamEffects } from '../features/bridge/useBridgeStreamEffects';
import { useChartBridgeEffects } from '../features/bridge/useChartBridgeEffects';
import { useSharedBridgeEffects } from '../features/bridge/useSharedBridgeEffects';
import { useLastChartSelectionEffects } from '../features/bridge/lastChartSelection/useLastChartSelectionEffects';
import { usePartialCloseAvailable } from '../features/partial-close/usePartialCloseAvailable';
import {
  useBridgeAccount,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useBridgePortfolio,
  useBridgeQuote,
  useBridgeQuoteSelector,
} from '../features/bridge/bridgeSelectors';
import { quoteDigits } from '../shared/format';
import { useOrderTicketStores } from '../features/order-ticket/draft/orderTicketContext';
import { useBridgeStoresOf, type BridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import {
  useChartWorkspaceInitEffects,
  useChartWorkspaceChartEffects,
  useChartWorkspaceResetEffects,
  useChartWorkspaceHotkeyEffect,
} from '../features/chart/workspace/useChartWorkspaceEffects';
import { useChartWorkspacePointerEffects } from '../features/chart/pointer/useChartWorkspacePointerEffects';
import {
  useChartWorkspaceMirrorRefEffect,
  useChartWorkspaceMirrorLayoutEffect,
} from '../features/chart/workspace/useChartWorkspaceMirrorEffects';
import { useOrderTicketEntryEffects } from '../features/order-ticket/pricing/useOrderTicketEntryEffects';
import { defaultOrderVolume } from '../features/order-ticket/sizing/defaultVolume';
import { useOrderTicketStopLossSnap } from '../features/order-ticket/stagedOrder/useOrderTicketStopLossSnap';
import { useOrderTicketOrderCheckEffects } from '../features/order-ticket/orderCheck/useOrderTicketOrderCheckEffects';
import { useOrderTicketRiskPreviewEffects } from '../features/order-ticket/riskPreview/useOrderTicketRiskPreviewEffects';
import { usePortfolioAccountResetEffect } from '../features/portfolio/usePortfolioAccountResetEffect';
import type { ChartWorkspaceState } from '../features/chart/workspace/useChartWorkspace';
import { useOrderTicketEntryRuntime } from '../features/order-ticket/pricing/useOrderTicketEntryRuntime';
import { useOrderTicketCheckRuntime } from '../features/order-ticket/orderCheck/useOrderTicketCheckRuntime';
import { useOrderTicketPreviewRuntime } from '../features/order-ticket/riskPreview/useOrderTicketPreviewRuntime';
import {
  useOrderTicketChartRuntime,
  type OrderTicketChartActions,
  type OrderTicketChartControls,
} from '../features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import type { BridgeTicketResponsePort } from '../features/bridge/bridgeTicketResponseHandlers';

export function LifecycleInitialization({
  workspace,
  session,
  execution,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  execution: ExecutionCommandActions;
}) {
  const { mounted: mountedRef, setChartError, currentSymbol, stores, marketData } = session;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, [mountedRef]);
  useExecutionCommandEffects(execution);
  useChartWorkspaceInitEffects(workspace, { setChartError, currentSymbol, stores, marketData });
  return null;
}

export function LifecyclePortfolioStream({
  session,
  workspace,
  ticket,
}: {
  session: BridgeSessionHandles;
  workspace: ChartWorkspaceState;
  ticket: Pick<OrderTicketChartActions, 'clearStagedWidget'>;
}) {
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
  useBridgeStreamEffects(
    { ...session, snapshot, instrument, account, portfolio, quotePrecision },
    {
      chart: workspace.chart,
      positionOverlayState: workspace.positionOverlayState,
      tradingSyncTick: workspace.tradingSyncTick,
      partialCloseAvailable,
      submitSwapPendingRef,
      clearStagedWidget: ticket.clearStagedWidget,
    },
  );
  return null;
}

export function LifecycleChartMarket({
  workspace,
  session,
  ticket,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  ticket: Pick<OrderTicketChartActions, 'clearStagedWidget'>;
}) {
  const market = useBridgeMarketSelector((m) => ({
    snapshot: m.snapshot,
    latestCandle: m.latestCandle,
    instrument: m.instrument,
  }));
  const loadingTimeframe = useStore(session.stores.market, (m) => m.loadingTimeframe);
  const status = useBridgeConnectionSelector((c) => c.status);
  const quote = useBridgeQuote();
  useChartWorkspaceChartEffects(workspace, { ...session, ...market, loadingTimeframe, status, quote }, ticket);
  return null;
}

export function LifecycleAccountAndCheck({
  workspace,
  session,
  controls,
  accountRefs,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  controls: OrderTicketChartControls;
  accountRefs: AccountRefs;
}) {
  const { accountLoginRef, brokerServerRef } = accountRefs;
  const snapshot = useBridgeMarketSelector((m) => m.snapshot);
  const symbolLoading = useBridgeMarketSelector((m) => m.symbolLoading);
  const historyWaitStartedAtMs = useStore(session.stores.market, (state) => state.historyWaitStartedAtMs);
  const status = useBridgeConnectionSelector((c) => c.status);
  const account = useBridgeAccount();
  useEffect(() => {
    accountLoginRef.current = account?.accountLogin;
    brokerServerRef.current = account?.brokerServer;
  }, [accountLoginRef, brokerServerRef, account?.accountLogin, account?.brokerServer]);
  const sessionState = { ...session, snapshot, status, account };
  const pending = symbolLoading || historyWaitStartedAtMs !== undefined;
  useLastChartSelectionEffects({ ...snapshot, pending }, status, account);
  const check = useOrderTicketCheckRuntime(sessionState);
  useOrderTicketOrderCheckEffects(check);
  useChartWorkspaceResetEffects(workspace, sessionState, {
    setEntry: controls.setEntry,
    setStopLoss: controls.setStopLoss,
    setTakeProfit: controls.setTakeProfit,
  });
  usePortfolioAccountResetEffect(sessionState);
  return null;
}

export function LifecycleTicketEntry() {
  const stores = useOrderTicketStores();
  const bridgeStores = useBridgeStoresOf('LifecycleTicketEntry');
  const needsQuote = useStore(
    stores.draft,
    (state) =>
      state.stagedOnChart || (!state.entry.trim() && !(state.priceMode === 'offset' && state.orderKind !== 'market')),
  );
  const quote = useBridgeQuoteSelector((q) => (needsQuote ? q : undefined));
  const getCurrentQuote = useCallback(() => bridgeStores.quote.getState().quote, [bridgeStores]);
  const tickSize = useBridgeMarketSelector((m) => positiveTickSize(m.instrument?.tickSize));
  const entry = useOrderTicketEntryRuntime({ quote, getCurrentQuote, tickSize });
  useOrderTicketEntryEffects(entry);
  return null;
}

export function LifecycleBootstrapAndGestures({
  workspace,
  session,
  accountRefs,
  ticketActions,
  ticketControls,
  bridgeTicket,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  accountRefs: AccountRefs;
  ticketActions: OrderTicketChartActions;
  ticketControls: OrderTicketChartControls;
  bridgeTicket: BridgeTicketResponsePort;
}) {
  const { chart, adapterRef, chartBridge } = workspace;
  const { accountLoginRef, brokerServerRef } = accountRefs;
  useSharedBridgeEffects({
    stores: session.stores,
    startup: session.startup,
    accountLoginRef,
    brokerServerRef,
    ticket: bridgeTicket,
    currentSymbol: session.currentSymbol,
  });
  useChartBridgeEffects(session, { chart, adapterRef, chartBridge, startup: session.startup });
  useChartWorkspaceHotkeyEffect(workspace, { unstageOrderDraft: ticketActions.unstageOrderDraft });
  useChartWorkspacePointerEffects(workspace, {
    unstageOrderDraft: ticketActions.unstageOrderDraft,
    toggleExit: ticketActions.toggleExit,
    ...ticketControls,
  });
  return null;
}

export function LifecycleTicketPreviewAndMirror({
  workspace,
  session,
  execution,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
  /** The confirmed close and reverse let the chart's ✕ and ⇄ chips skip the dialog while one-click trading is on. */
  execution: ExecutionProviderActions;
}) {
  const stores = useOrderTicketStores();
  const { stagedOnChart, needsQuote } = useStore(
    stores.draft,
    useShallow((s) => ({
      stagedOnChart: s.stagedOnChart,
      needsQuote: s.stagedOnChart || s.slOn || s.tpOn,
    })),
  );
  const { snapshot, instrument, latestCandle } = useBridgeMarketSelector((m) => ({
    snapshot: m.snapshot,
    instrument: m.instrument,
    latestCandle: stagedOnChart ? m.latestCandle : undefined,
  }));
  const status = useBridgeConnectionSelector((c) => c.status);
  const account = useBridgeAccount();
  const dispatchEnabled = useExecutionDispatchEnabled();
  const quote = useBridgeQuoteSelector((q) => (needsQuote ? q : undefined));
  const ticketInputs = { ...session, instrument, account, quote, snapshot, status };
  const preview = useOrderTicketPreviewRuntime(ticketInputs);
  const ticketChart = useOrderTicketChartRuntime(ticketInputs);
  // Keeps the untouched Units-mode volume at the current symbol's minimum: it replaces the fallback once
  // metadata arrives and follows a symbol change. A volume the user typed (volumeManual) is never replaced,
  // and risk modes size their own volume.
  const setOrderVolume = stores.setters.draft.setOrderVolume;
  const { unitsMode, volumeManual, orderVolume } = useStore(
    stores.draft,
    useShallow((state) => ({
      unitsMode: state.unitsMode,
      volumeManual: state.volumeManual,
      orderVolume: state.orderVolume,
    })),
  );
  const defaultVolume = defaultOrderVolume(instrument);
  useEffect(() => {
    // A cleared field means the user is about to type a fresh volume: do not refill it underneath them.
    if (unitsMode === 'units' && !volumeManual && orderVolume.trim() !== '' && orderVolume !== defaultVolume) {
      setOrderVolume(defaultVolume);
    }
  }, [unitsMode, volumeManual, orderVolume, defaultVolume, setOrderVolume]);
  useOrderTicketStopLossSnap(ticketChart.slBand, instrument?.digits, positiveTickSize(instrument?.tickSize));
  useOrderTicketRiskPreviewEffects(preview.input, preview.riskBasis);
  useChartWorkspaceMirrorRefEffect(
    workspace,
    { instrument },
    { stagedOnChart: ticketChart.stagedOnChart },
    execution,
    dispatchEnabled,
  );
  useChartWorkspaceMirrorLayoutEffect(workspace, { instrument, snapshot, latestCandle, quote }, ticketChart);
  return null;
}
