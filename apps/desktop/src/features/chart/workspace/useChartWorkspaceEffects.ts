import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { ChartController } from '../engine/surface/chartController';
import { CHART_TOOL_PLUGINS, DEFAULT_CHART_TOOL_ID, findChartToolPlugin } from '../../tools/registry';
import { CHART_INDICATOR_PLUGINS } from '../../indicators/registry';
import { indicatorStatusLineWords } from '../../indicators/indicatorLegendTitle';
import { Mt5DataAdapter } from '../engine/bars/mt5DataAdapter';
import { bridgeIdentityKey } from '../../../shared/bridge/bridgeIdentity';
import {
  isStaleMarketQuote,
  marketStatusLabel,
  marketStatusOf,
  openMarketClockOf,
  sessionOfSymbol,
} from '../engine/legend/marketStatus';
import { positiveTickSize, quoteDigits } from '../../../shared/format';
import { parsePositiveNumber } from '../../../shared/finiteNumber';
import { useNotifyError } from '../../../shared/ui/notification/ErrorNotifications';
import { createMt5HistoryTransport } from '../../bridge/market/mt5HistoryTransport';
import { createIndicatorSeriesSource } from '../../bridge/market/indicatorSeriesTransport';
import { createIndicatorTickSource } from '../../bridge/market/indicatorTicksTransport';
import { paintSavedBarsPicture } from '../../bridge/savedBars/savedBarsPicture';
import type { ChartTypeBarsPort } from '../engine/bars/chartTypeBars';
import { chartTypeCandles } from '../chartTypes/chartTypeCandles';
import { computeChartTypeBars } from '../chartTypes/chartTypeCommands';
import { chartTypeSpecOf } from '../chartTypes/chartTypeSpecs';
import { useInlineTextEditStore } from '../../tools/drawingToolbar/inlineTextEditStore';
import { useMagnet } from '../../tools/magnet/magnetSettings';
import { useMagnetKeyHold } from '../../tools/magnet/useMagnetKeyHold';
import { useHide } from '../../tools/hide/hideSettings';
import { useKeepDrawing } from '../../tools/keepDrawing/keepDrawingSettings';
import { useLock } from '../../tools/lock/lockSettings';
import type { BridgeSessionState } from '../../bridge/bridgeSession';
import type { BridgeSessionLifecycleState } from '../../bridge/BridgeSessionProvider';
import type { QuoteSnapshot } from '../../../shared/bridge/types';
import type { OrderTicketStores } from '../../order-ticket/draft/orderTicketStores';
import { createToolMarketState } from './toolMarketState';
import type { ChartWorkspaceState } from './useChartWorkspace';
import {
  createChartTeardownRecord,
  deferChartTeardown,
  takeBackChart,
  tearDownChart,
  type ChartBuild,
  type ChartBuildTarget,
} from './chartTeardown';

/**
 * Whether an open menu or popup answered an Escape press: it marks the press with preventDefault, so the
 * chart-level Escape shortcuts leave it alone. The chart host marks the Escape it handles itself for its
 * own reasons, and that press must still drop the staged order draft.
 */
function menuAnswered(event: KeyboardEvent): boolean {
  const target = event.target;
  const chartHost = target instanceof Element && target.classList.contains('chart-host');
  return event.defaultPrevented && !chartHost;
}

/**
 * The engine's chart-type port, answered by the backend: the candles the chart holds go to
 * `compute_chart_type_bars` with the spec the settings chose, and the bars it draws come back as candles the
 * chart can hold. Read-only — the command reads nothing but the candles it is given.
 */
function createChartTypeBarsPort(): ChartTypeBarsPort {
  return {
    transform: (candles, appearance) =>
      computeChartTypeBars(candles, chartTypeSpecOf(appearance)).then(chartTypeCandles),
  };
}

export function useChartWorkspaceInitEffects(
  workspace: ChartWorkspaceState,
  session: Pick<BridgeSessionState, 'setChartError' | 'currentSymbol' | 'stores' | 'marketData'> & {
    preloadedSavedBarsRef?: BridgeSessionState['preloadedSavedBarsRef'];
    setSavedBarsShown?: BridgeSessionState['setSavedBarsShown'];
    hidden?: boolean;
  },
): void {
  const notifyError = useNotifyError();
  const inlineTextEditStore = useInlineTextEditStore();
  const { releaseDrawings } = useLock();
  const { showAllForNewDrawing } = useHide();
  const {
    chartHost,
    chart,
    pointerMovedRef,
    momentPickedRef,
    rangeShownRef,
    adapterRef,
    chartBridge,
    fieldStore,
    positionOverlayState,
    stagedOrderState,
    priceLinesState,
    selectChartTool,
  } = workspace;
  const { setChartError, currentSymbol, stores, marketData, preloadedSavedBarsRef, setSavedBarsShown, hidden } =
    session;
  const visible = !(hidden ?? false);
  const visibleRef = useRef(visible);
  const chartRef = chart;
  const chartTeardown = useRef(createChartTeardownRecord());
  // Both commands are stable, so the chart the layout effect builds is never rebuilt for a new drawing.
  const newDrawingStarted = useCallback(() => {
    releaseDrawings();
    showAllForNewDrawing();
  }, [releaseDrawings, showAllForNewDrawing]);
  useLayoutEffect(() => {
    const teardownRecord = chartTeardown.current;
    const host = chartHost.current;
    if (!host) {
      return;
    }

    function buildChart(buildTarget: ChartBuildTarget): ChartBuild {
      const adapter = new Mt5DataAdapter(createMt5HistoryTransport(chartBridge));
      // The symbol's details and the account's money are read live from the session's stores, so a tool
      // never paints a stale instrument or a currency the account no longer has.
      const toolMarket = createToolMarketState(stores, () => currentSymbol.current);
      let instance: ChartController | undefined;
      let stopWatchingTextEdits: (() => void) | undefined;
      let stopWatchingMarket: (() => void) | undefined;
      try {
        instance = new ChartController(
          buildTarget.host,
          {
            positions: positionOverlayState.current,
            staged: stagedOrderState.current,
            priceLines: priceLinesState.current,
          },
          {
            // Tools read the app's accepted selection and talk to market data only through this port.
            currentMarket: {
              symbol: () => currentSymbol.current,
              quote: () => stores.quote.getState().quote,
              instrument: toolMarket.instrument,
              accountMoney: toolMarket.accountMoney,
            },
            marketDataPort: marketData.port,
            notifyError: buildTarget.notifyError,
            // Starting a drawing while the drawings are locked or hidden releases the lock and shows them again.
            newDrawingStarted: buildTarget.newDrawingStarted,
            // A drawing's `+ Add text` cue, or one of its own text boxes, opens this workspace's editor.
            requestTextEdit: (request) => inlineTextEditStore.getState().open(request),
            // A drawing whose text is being edited in place leaves it to the editor instead of painting it; a
            // drawing of several texts answers for the one text the tool names.
            isEditingText: (toolId, drawingId, textKey) => {
              const req = inlineTextEditStore.getState().request;
              if (req === null || req.toolId !== toolId || req.drawingId !== drawingId) {
                return false;
              }
              return textKey === undefined || req.textKey === textKey;
            },
            toolDefinitions: CHART_TOOL_PLUGINS,
            indicatorDefinitions: CHART_INDICATOR_PLUGINS,
            indicatorLegendWords: indicatorStatusLineWords,
            indicatorSeriesSource: createIndicatorSeriesSource(() => currentSymbol.current, chartBridge),
            indicatorTickSource: createIndicatorTickSource(() => currentSymbol.current, chartBridge),
            chartTypeBars: createChartTypeBarsPort(),
            defaultToolId: DEFAULT_CHART_TOOL_ID,
          },
        );
        instance.pointer.onMoved = (position) => pointerMovedRef.current?.(position);
        instance.syncedView.onMomentPicked = (timeSeconds) => momentPickedRef.current?.(timeSeconds);
        instance.syncedView.onRangeShown = (range) => rangeShownRef.current?.(range);
        instance.onToolRelease = () => selectChartTool(DEFAULT_CHART_TOOL_ID);
        instance.onToolStart = (toolId) => {
          const plugin = findChartToolPlugin(toolId);
          if (plugin === undefined) {
            return;
          }
          selectChartTool(plugin.id);
        };
        // The new renderer starts on the default tool, so it takes the tool the store already picked;
        // reading the store here, not through a dependency, keeps a later pick from rebuilding the chart.
        instance.toolInput.selectTool(fieldStore.getState().activeChartToolId);
        const repaintToolOverlays = () => instance?.refreshOverlays();
        // Opening or closing the editor changes what the chart paints of that drawing's text, so each
        // move of the request repaints the canvas itself rather than waiting for the next pointer event.
        stopWatchingTextEdits = inlineTextEditStore.subscribe(repaintToolOverlays);
        // A tool paints the symbol's details and the account's money, so a change of either repaints the
        // canvas even while no quote arrives on a closed market.
        stopWatchingMarket = toolMarket.watch(repaintToolOverlays);
      } catch {
        setChartError('Chart renderer could not be initialized.');
        // Only the renderer is missing: a controller already made goes now, while the watches and the
        // data adapter are released at the effect's cleanup like any other build's.
        instance?.destroy();
        instance = undefined;
      }
      return { ...buildTarget, instance, adapter, stopWatchingTextEdits, stopWatchingMarket };
    }

    const buildTarget: ChartBuildTarget = { host, notifyError, newDrawingStarted };
    const build = takeBackChart(teardownRecord, buildTarget) ?? buildChart(buildTarget);
    chartRef.current = build.instance ?? null;
    adapterRef.current = build.adapter;
    build.instance?.setVisible(visibleRef.current);
    const preloaded = preloadedSavedBarsRef?.current;
    if (preloadedSavedBarsRef !== undefined && preloaded !== undefined) {
      if (build.instance !== undefined && build.instance.getData().length === 0) {
        paintSavedBarsPicture(
          build.instance,
          preloaded.selection,
          preloaded.bars,
          setSavedBarsShown ?? (() => undefined),
        );
      } else if (build.instance === undefined) {
        preloadedSavedBarsRef.current = undefined;
        setSavedBarsShown?.(false);
      }
    }
    return () => {
      if (chartRef.current === build.instance) {
        chartRef.current = null;
      }
      if (adapterRef.current === build.adapter) {
        adapterRef.current = null;
      }
      // A build with no renderer is taken back by no one, so it goes now instead of on a microtask.
      if (build.instance === undefined) {
        tearDownChart(build);
        return;
      }
      deferChartTeardown(teardownRecord, build);
    };
  }, [
    adapterRef,
    chartBridge,
    chartHost,
    chartRef,
    currentSymbol,
    fieldStore,
    inlineTextEditStore,
    marketData,
    momentPickedRef,
    newDrawingStarted,
    notifyError,
    pointerMovedRef,
    positionOverlayState,
    rangeShownRef,
    setChartError,
    selectChartTool,
    stagedOrderState,
    priceLinesState,
    preloadedSavedBarsRef,
    setSavedBarsShown,
    stores,
  ]);
  useLayoutEffect(() => {
    visibleRef.current = visible;
    try {
      chartRef.current?.setVisible(visible);
    } catch {
      setChartError('Live bar could not be rendered.');
    }
  }, [chartRef, setChartError, visible]);
  useEffect(() => {
    const cancelTool = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        menuAnswered(event) ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      chartRef.current?.toolInput.selectTool(DEFAULT_CHART_TOOL_ID);
      selectChartTool(DEFAULT_CHART_TOOL_ID);
    };
    window.addEventListener('keydown', cancelTool);
    return () => window.removeEventListener('keydown', cancelTool);
  }, [chartRef, selectChartTool]);
}

export function useChartWorkspaceChartEffects(
  workspace: ChartWorkspaceState,
  session: Pick<
    BridgeSessionLifecycleState,
    | 'instrument'
    | 'loadingTimeframe'
    | 'snapshot'
    | 'setLoadingTimeframe'
    | 'setChartError'
    | 'currentSymbol'
    | 'setQuote'
    | 'setInstrument'
    | 'targetSymbol'
    | 'status'
  > & {
    stores: Pick<BridgeSessionState['stores'], 'quote'>;
    savedBarsShown: boolean;
  },
): void {
  const { chart, setPendingModification, priceLinesState } = workspace;
  const {
    instrument,
    loadingTimeframe,
    savedBarsShown,
    snapshot,
    stores,
    setLoadingTimeframe,
    setChartError,
    currentSymbol,
    setQuote,
    setInstrument,
    targetSymbol,
    status,
  } = session;
  const priceLinesRef = priceLinesState;
  const currentSymbolRef = currentSymbol;
  const magnet = useMagnet();
  const keepDrawing = useKeepDrawing();
  const lock = useLock();
  const hide = useHide();
  // The chart is created in a layout effect, so it exists here on mount; every later settings change reaches it.
  useEffect(() => {
    chart.current?.magnet.configure({
      enabled: magnet.enabled,
      mode: magnet.mode,
      snapToIndicators: magnet.snapToIndicators,
    });
  }, [chart, magnet.enabled, magnet.mode, magnet.snapToIndicators]);
  // The chart's drawings lock follows the store, including the lock saved before the chart was built.
  useEffect(() => {
    chart.current?.drawings.setAllLocked(lock.drawingsLocked);
  }, [chart, lock.drawingsLocked]);
  // A finished drawing keeps its tool active while the stay-in-drawing switch is on, as the store says.
  useEffect(() => {
    chart.current?.setStaysInDrawingMode(keepDrawing.enabled);
  }, [chart, keepDrawing.enabled]);
  // The chart's three hide switches follow the store, one effect per switch, so each change reaches only its part.
  useEffect(() => {
    chart.current?.drawings.setAllHidden(hide.drawingsHidden);
  }, [chart, hide.drawingsHidden]);
  useEffect(() => {
    chart.current?.indicators.setAllHidden(hide.indicatorsHidden);
  }, [chart, hide.indicatorsHidden]);
  useEffect(() => {
    chart.current?.setTradingMarksHidden(hide.positionsHidden);
  }, [chart, hide.positionsHidden]);
  // A held Ctrl or Cmd inverts the magnet and Shift switches it off until the key is released.
  useMagnetKeyHold(chart);
  useEffect(() => {
    chart.current?.setConnectionStatus(
      status.state,
      bridgeIdentityKey({ terminal: status.terminal, account: status.account, server: status.server }),
    );
  }, [chart, status.state, status.terminal, status.account, status.server]);
  // A live quote reaches the chart straight from the session's quote store, so the legend's dot, the price
  // precision and the bid/ask lines follow every tick without this component rendering again.
  useEffect(() => {
    const state = priceLinesRef.current;
    let shownStatus: ReturnType<typeof marketStatusOf> | undefined;
    let shownLabel: ReturnType<typeof marketStatusLabel> | undefined;
    const applyLiveQuote = (nextQuote: QuoteSnapshot | undefined): void => {
      // The legend's dot describes the symbol on screen: its own session from the ones the EA follows, so a
      // report the EA made for another symbol reads as unknown until the next heartbeat names this one.
      const marketSession = sessionOfSymbol(status, snapshot.symbol);
      const lastQuoteMs =
        nextQuote !== undefined && snapshot.symbol !== undefined && nextQuote.symbol === snapshot.symbol
          ? nextQuote.timeMs
          : undefined;
      const staleQuote =
        status.state === 'connected' &&
        snapshot.symbol !== undefined &&
        marketSession?.symbol === snapshot.symbol &&
        isStaleMarketQuote(marketSession, lastQuoteMs);
      const marketStatus = marketStatusOf({
        bridgeState: status.state,
        session: marketSession,
        shownSymbol: snapshot.symbol,
        lastQuoteMs,
      });
      const marketLabel = marketStatusLabel({
        status: marketStatus,
        bridgeState: status.state,
        staleQuote,
      });
      // Only a legend that changed repaints, so a tick that leaves it alone costs no chart work.
      if (marketStatus !== shownStatus || marketLabel !== shownLabel) {
        shownStatus = marketStatus;
        shownLabel = marketLabel;
        chart.current?.setMarketStatus(marketStatus, marketLabel);
        chart.current?.setOpenMarketClock(openMarketClockOf(marketStatus, marketSession));
      }
      state.digits = instrument?.digits ?? (nextQuote ? quoteDigits(nextQuote.bid, nextQuote.ask) : 2);
      // The saved picture keeps its own decimals while it shows, so live precision waits for the live window.
      if (!savedBarsShown) {
        chart.current?.setPricePrecision(state.digits);
      }
      const ask = nextQuote && Number(nextQuote.ask) > 0 ? Number(nextQuote.ask) : undefined;
      const bid = nextQuote && Number(nextQuote.bid) > 0 ? Number(nextQuote.bid) : undefined;
      const last = parsePositiveNumber(nextQuote?.last);
      // The controller writes the shared state itself, so this only fills it while no chart is built:
      // writing it first would hide the change from the controller's unchanged-quote guard.
      if (chart.current) {
        chart.current.applyQuote({ ask, bid, last }, nextQuote);
        return;
      }
      state.ask = ask;
      state.bid = bid;
      state.last = last;
    };
    applyLiveQuote(stores.quote.getState().quote);
    return stores.quote.subscribe((next) => applyLiveQuote(next.quote));
  }, [chart, instrument?.digits, priceLinesRef, savedBarsShown, snapshot.symbol, status, stores]);
  // The title names the instrument on screen: metadata of another symbol describes nothing here.
  useEffect(() => {
    const description = instrument?.symbol === snapshot.symbol ? instrument?.description : undefined;
    chart.current?.statusLine().setSymbolDescription(description);
  }, [chart, instrument?.description, instrument?.symbol, snapshot.symbol]);
  // A range bar's countdown measures its span in the symbol's ticks: metadata of another symbol measures nothing.
  useEffect(() => {
    const tickSize = instrument?.symbol === snapshot.symbol ? positiveTickSize(instrument?.tickSize) : undefined;
    chart.current?.setTickSize(tickSize);
  }, [chart, instrument?.symbol, instrument?.tickSize, snapshot.symbol]);
  useEffect(() => {
    setPendingModification(undefined);
  }, [setPendingModification, snapshot.symbol, snapshot.timeframe]);
  useEffect(() => {
    chart.current?.setCountdownPending(loadingTimeframe !== undefined);
    if (loadingTimeframe && snapshot.timeframe === loadingTimeframe) {
      setLoadingTimeframe(undefined);
      setChartError(undefined);
    }
  }, [chart, loadingTimeframe, setChartError, setLoadingTimeframe, snapshot.timeframe]);
  useEffect(() => {
    currentSymbolRef.current = snapshot.symbol;
    setQuote((previous) => (previous && previous.symbol === snapshot.symbol ? previous : undefined));
    setInstrument((previous) => {
      if (previous?.symbol === snapshot.symbol) {
        return previous;
      }
      if (targetSymbol.current === snapshot.symbol) {
        return previous;
      }
      return undefined;
    });
  }, [currentSymbolRef, setInstrument, setQuote, snapshot.symbol, targetSymbol]);
}

/** What this chart alone drops: its tools, its symbol's details and its quote, never the shared account. */
export function useChartWorkspaceResetEffects(
  workspace: ChartWorkspaceState,
  session: Pick<
    BridgeSessionLifecycleState,
    | 'status'
    | 'snapshot'
    | 'loadingTimeframeRef'
    | 'targetSymbol'
    | 'pendingMetadata'
    | 'setLoadingTimeframe'
    | 'setQuote'
    | 'setInstrument'
    | 'setSymbolLoading'
  >,
): void {
  const { chart } = workspace;
  const {
    status,
    snapshot,
    loadingTimeframeRef,
    targetSymbol,
    pendingMetadata,
    setLoadingTimeframe,
    setQuote,
    setInstrument,
    setSymbolLoading,
  } = session;
  const targetSymbolRef = targetSymbol;
  const pendingMetadataRef = pendingMetadata;
  useEffect(() => {
    if (status.state !== 'connected') {
      setLoadingTimeframe(undefined);
      loadingTimeframeRef.current = undefined;
      chart.current?.resetTools('disconnect');
      chart.current?.refreshOverlays();
      setSymbolLoading(false);
      targetSymbolRef.current = undefined;
      pendingMetadataRef.current = undefined;
      setQuote(undefined);
      setInstrument(undefined);
    }
  }, [
    chart,
    loadingTimeframeRef,
    pendingMetadataRef,
    setInstrument,
    setLoadingTimeframe,
    setQuote,
    setSymbolLoading,
    status.state,
    targetSymbolRef,
  ]);
  // SYMBOL change. Drawings are time/price anchored: a line drawn on one instrument
  // is noise on another (the stale-lines bug class), so every tool drops its drawing
  // and anything computed for it (their stale-event guards stay in place). Timeframe
  // changes keep drawings (standard chart behavior).
  useLayoutEffect(() => {
    chart.current?.resetTools('symbol');
    chart.current?.refreshOverlays();
  }, [chart, snapshot.symbol]);
  // TIMEFRAME change: the profile is tick-based over a FIXED TIME range and the
  // drawing's anchors are time-based — both survive the switch, so only the layout
  // resize (new bar spacing) repaints.
  useLayoutEffect(() => {
    chart.current?.refreshOverlays();
  }, [chart, snapshot.timeframe]);
}

/** The one account and its money belong to the connection that reported them, so a disconnect drops both. */
export function useSharedBridgeDisconnectResetEffect(
  session: Pick<BridgeSessionLifecycleState, 'status' | 'setAccount' | 'setPortfolio'>,
): void {
  const { status, setAccount, setPortfolio } = session;
  useEffect(() => {
    if (status.state !== 'connected') {
      setAccount(undefined);
      setPortfolio(undefined);
    }
  }, [setAccount, setPortfolio, status.state]);
}

/** Which chart the draft was last reset for: the key names the chart, the rest says what it showed. */
interface ActiveChartDraft {
  key: string;
  symbol: string | undefined;
  timeframe: string | undefined;
}

/**
 * Another chart taking over keeps the draft while it shows the same symbol, whatever its timeframe. A
 * changed symbol, or a timeframe change on the chart that stayed active, sends the draft back to empty.
 */
function draftResets(previous: ActiveChartDraft | undefined, next: ActiveChartDraft): boolean {
  if (previous === undefined || previous.symbol !== next.symbol) {
    return true;
  }
  return previous.key === next.key && previous.timeframe !== next.timeframe;
}

/**
 * The one draft follows the active chart: its fields empty and its staged widget goes when the active
 * symbol changes, or when the timeframe of the chart that stayed active changes. Both effects keep
 * their own record of the chart they last saw, so the layout effect never consumes the passive one.
 */
export function useActiveChartTicketResetEffects(
  chartKey: string,
  session: Pick<BridgeSessionLifecycleState, 'snapshot'>,
  ticket: Pick<OrderTicketStores['setters']['draft'], 'setEntry' | 'setStopLoss' | 'setTakeProfit'> & {
    clearStagedWidget: () => boolean;
  },
): void {
  const { symbol, timeframe } = session.snapshot;
  const { clearStagedWidget, setEntry, setStopLoss, setTakeProfit } = ticket;
  const shown = useRef<ActiveChartDraft | undefined>(undefined);
  const staged = useRef<ActiveChartDraft | undefined>(undefined);
  useLayoutEffect(() => {
    const next: ActiveChartDraft = { key: chartKey, symbol, timeframe };
    const resets = draftResets(shown.current, next);
    shown.current = next;
    if (!resets) {
      return;
    }
    setEntry('');
    setStopLoss('');
    setTakeProfit('');
  }, [chartKey, setEntry, setStopLoss, setTakeProfit, symbol, timeframe]);
  useEffect(() => {
    const next: ActiveChartDraft = { key: chartKey, symbol, timeframe };
    const resets = draftResets(staged.current, next);
    staged.current = next;
    if (resets) {
      clearStagedWidget();
    }
  }, [chartKey, clearStagedWidget, symbol, timeframe]);
}

export function useChartWorkspaceHotkeyEffect(
  workspace: ChartWorkspaceState,
  ticket: { unstageOrderDraft: () => void },
): void {
  const { stagedActiveRef } = workspace;
  const { unstageOrderDraft } = ticket;
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || menuAnswered(event)) {
        return;
      }
      if (stagedActiveRef.current) {
        unstageOrderDraft();
      }
    };
    // Bubble phase, so a menu, popup or modal that answers Escape has already marked or stopped the press.
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [stagedActiveRef, unstageOrderDraft]);
}
