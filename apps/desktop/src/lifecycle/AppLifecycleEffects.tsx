import { useCallback, useEffect } from 'react';
import { positiveTickSize } from '../shared/format';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { AccountRefs } from '../features/bridge/bridgeEventTypes';
import { useExecutionCommandEffects } from '../features/execution/useExecutionCommands';
import { useExecutionActions } from '../features/execution/ExecutionProvider';
import { useSharedBridgeEffects } from '../features/bridge/useSharedBridgeEffects';
import type { SharedBridge } from '../features/bridge/SharedBridgeProvider';
import { useLastChartSelectionEffects } from '../features/bridge/lastChartSelection/useLastChartSelectionEffects';
import {
  useBridgeAccount,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useBridgeQuoteSelector,
} from '../features/bridge/bridgeSelectors';
import { useOrderTicketStores } from '../features/order-ticket/draft/orderTicketContext';
import { useBridgeStoresOf, type BridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import { useActiveChartKey } from '../features/open-charts/OpenChartsProvider';
import {
  useActiveChartTicketResetEffects,
  useChartWorkspaceHotkeyEffect,
  useSharedBridgeDisconnectResetEffect,
} from '../features/chart/workspace/useChartWorkspaceEffects';
import {
  useChartWorkspaceMirrorLayoutEffect,
  useChartWorkspaceStagedActiveMirrorEffect,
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
  useOrderTicketChartActions,
  useOrderTicketChartRuntime,
  type OrderTicketChartActions,
  type OrderTicketChartControls,
} from '../features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import type { BridgeTicketResponsePort } from '../features/bridge/bridgeTicketResponseHandlers';

/** The execution commands the one order ticket sends, answered once for the whole window. */
export function LifecycleExecution() {
  const execution = useExecutionActions();
  useExecutionCommandEffects(execution);
  return null;
}

/** The account every shared surface follows: its identity, its last chart choice, its order check and its money. */
export function LifecycleAccountAndCheck({
  session,
  accountRefs,
}: {
  session: BridgeSessionHandles;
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
  useSharedBridgeDisconnectResetEffect(sessionState);
  usePortfolioAccountResetEffect(sessionState);
  return null;
}

/**
 * The one draft follows the active chart: switching to another chart of the same symbol keeps it, so only
 * the symbol of the chart on screen and the timeframe of the chart that stayed active reset it.
 */
export function LifecycleTicketChartReset({
  session,
  controls,
}: {
  session: BridgeSessionHandles;
  controls: OrderTicketChartControls;
}) {
  const snapshot = useBridgeMarketSelector((market) => market.snapshot);
  const activeChartKey = useActiveChartKey();
  const { clearStagedWidget } = useOrderTicketChartActions();
  const ticketReset = {
    clearStagedWidget,
    setEntry: controls.setEntry,
    setStopLoss: controls.setStopLoss,
    setTakeProfit: controls.setTakeProfit,
  };
  useActiveChartTicketResetEffects(activeChartKey, { ...session, snapshot }, ticketReset);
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

/**
 * The listeners and the keys the whole window answers: the bridge connection outlives every chart, so the
 * shared part never waits for a chart of its own, and the Escape hotkey unstages the active chart's draft.
 */
export function LifecycleBootstrapAndGestures({
  workspace,
  accountRefs,
  ticketActions,
  bridgeTicket,
  sharedBridge,
  currentSymbol,
}: {
  workspace: ChartWorkspaceState;
  accountRefs: AccountRefs;
  ticketActions: OrderTicketChartActions;
  bridgeTicket: BridgeTicketResponsePort;
  sharedBridge: SharedBridge;
  /** Read live through the open charts store, so a chart taking over never rebuilds the listeners. */
  currentSymbol: { current: string | undefined };
}) {
  const { accountLoginRef, brokerServerRef } = accountRefs;
  useSharedBridgeEffects({
    stores: sharedBridge.stores,
    startup: sharedBridge.startup,
    accountLoginRef,
    brokerServerRef,
    ticket: bridgeTicket,
    currentSymbol,
  });
  useChartWorkspaceHotkeyEffect(workspace, { unstageOrderDraft: ticketActions.unstageOrderDraft });
  return null;
}

/** The ticket's sizing, preview and staged widget, all shown on the one active chart. */
export function LifecycleTicketPreviewAndMirror({
  workspace,
  session,
}: {
  workspace: ChartWorkspaceState;
  session: BridgeSessionHandles;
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
  useChartWorkspaceMirrorLayoutEffect(workspace, { instrument, snapshot, latestCandle, quote }, ticketChart);
  useChartWorkspaceStagedActiveMirrorEffect(workspace, { stagedOnChart: ticketChart.stagedOnChart });
  return null;
}
