import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { BridgeState, Candle, QuoteSnapshot } from '../../../../shared/bridge/types';
import type { RenderBar } from '../bars/renderBar';
import type { TimeModel } from '../bars/timeModel';
import { releaseHitAreas, type ChartOverlayState } from './buildChartPlugins';
import type { RenderViewport } from './overlayRenderer';
import { createChartSurface } from './chartSurface';
import { ChartPointer } from './chartPointer';
import type { ChartAppearance, ChartSizedLineAppearance } from './chartAppearance';
import type { ChartScalesAppearance, ChartScalesState } from './chartScalesAppearance';
import { ChartScalesPresenter } from './chartScalesPresenter';
import { ChartAppearanceController } from './chartAppearanceController';
import type { ChartStatusLine } from '../legend/chartStatusLine';
import type { MarketStatus } from '../legend/marketStatus';
import type { BrokerQuote } from '../brokerTime/brokerTime';
import { PriceAxisTagsPrimitive } from '../quotes/priceAxisTagsPrimitive';
import { PriceScaleController, type PriceScaleState } from '../priceScale/priceScaleController';
import { BarSeriesController } from '../bars/barSeriesController';
import type { BarStyleAppearance } from '../barStyle/barStyleAppearance';
import { HistoryViewportMode } from '../bars/historyViewportMode';
import { PriceLineController } from '../quotes/priceLineController';
import type { QuotePrices } from '../quotes/drawnQuote';
import { detachQuoteOverlay, type QuoteOverlayCanvas } from '../quotes/quoteOverlayCanvas';
import type { TradingDisplayOptions } from '../trading/tradingDisplayOptions';
import { TradingMarksDisplay } from '../trading/tradingMarksDisplay';
import type { ChartZoom } from '../viewport/chartZoom';
import type { SyncedView } from '../viewport/syncedView';
import { ViewportController, type DiagnosticViewport } from '../viewport/viewportController';
import type { ChartDrawTarget, ChartToolResetReason } from '../tools/toolContract';
import { DrawingMagnet } from '../tools/drawingMagnet';
import { ChartToolSet, type ChartToolInput } from '../tools/toolSet';
import { ChartDrawings } from '../drawings/chartDrawings';
import { WorkspacePrimitive } from './workspacePrimitive';
import type { DrawingHostOrder, PricePaneStacking } from './pricePaneStacking';
import type { OwnPanePainter } from './ownPanePainting';
import { installChartDevTestApi, type DevTestApiHandle } from './devTestApi';
import type { ChartControllerOptions } from './chartControllerOptions';
import { ChartHistory, type ReplaceHistoryOptions } from './chartHistory';
import type { ChartFootprintView } from './chartFootprintView';
import { ChartReadouts } from './chartReadouts';
import { createChartIndicators } from './chartIndicatorWiring';
import { createChartPresentation } from './chartPresentationWiring';
import type { IndicatorLayer } from '../indicators/indicatorLayer';
import type { IndicatorRuntime } from '../indicators/indicatorRuntime';
import { ChartIndicators } from '../indicators/chartIndicators';
import { IndicatorSelection } from '../indicators/indicatorSelection';
import type { IndicatorLegendCommands } from '../legend/indicatorLegend';
import { ChartLiveBars } from './chartLiveBars';
import { ChartHostCanvases } from './chartHostCanvases';
import { createHiddenChartUpdates, type HiddenChartUpdates } from './hiddenChartUpdates';
import type { ChartTypeBarSource } from '../bars/chartTypeBars';
import { createChartTypeBars } from './chartTypeWiring';

/**
 * One class owns the chart surface's lifecycle: the handles chartFactory builds,
 * the primitives attached to them, and their disposal. Everything else the chart
 * does is delegated to a collaborator, and the ordering between them is what
 * stays here.
 */
export class ChartController {
  private readonly chart: IChartApi;
  private readonly candles: ISeriesApi<'Candlestick'>;
  private readonly priceLines: PriceLineController;
  private readonly tradingMarks: TradingMarksDisplay;
  private readonly primitive: WorkspacePrimitive;
  /** The empty host series the drawings paint from, one per run of them, placed among the pane's series. */
  private readonly stacking: PricePaneStacking;
  private readonly hostCanvases: ChartHostCanvases;
  readonly footprints: ChartFootprintView; // the style's columns and the legend notice of what its ticks miss
  // The legend it sits in and the broker clock its dates are read in, with the countdown tag that counts the
  // same clock and the room the footprint style's columns need: one unit, because each of them reports the
  // broker's current state and writes its times with the one format the chart applies.
  private readonly readouts: ChartReadouts;
  private readonly scaleControls: PriceScaleController;
  private readonly scales: ChartScalesPresenter;
  // Every tool shares the pointer's time/price labels, and the tools' and synced crosshair's
  // above-trading-overlays layer is painted by it just before them. Its labels are attached for the
  // chart's life, drawn while the own pointer or a synced crosshair is on the pane.
  readonly pointer: ChartPointer;
  // The Bid/Ask lines are native price lines; their tags are price-axis labels
  // positioned by this primitive, because the library's own label alignment
  // restacks them around the last price on every tick (see the chart options).
  private readonly priceTags = new PriceAxisTagsPrimitive();
  // The Bid/Ask lines and the axis tags (Ask, Bid, countdown, symbol) are painted on transparent canvases
  // over the chart, so a quote tick or a countdown second never invalidates the library.
  private readonly quoteOverlay: QuoteOverlayCanvas;
  // The bar cache, its interval and the price precision are owned by
  // BarSeriesController; the `bars` accessor below is the read-only seam onto it.
  private readonly data: BarSeriesController;
  /** The drawing magnet the tools snap their points' prices through; the app configures its settings. */
  readonly magnet: DrawingMagnet;
  /** The candles the broker sent, and the bars a chart type draws from them while one is the bar style. */
  private readonly chartTypeBars: ChartTypeBarSource;
  private symbol = '';
  private removed = false;
  private readonly appearance: ChartAppearanceController;
  private readonly liveBars: ChartLiveBars;
  private readonly liveUpdates: HiddenChartUpdates;
  private readonly view: ViewportController;
  private readonly tools: ChartToolSet;
  /** Pointer and selection commands for the active tool; the same tool set, narrowed to what input routing needs. */
  readonly toolInput: ChartToolInput;
  private readonly history: ChartHistory;
  /** Selection, user commands and saved records of the chart's drawings. */
  readonly drawings: ChartDrawings;
  /** The zoom steps the user took, which the zoom commands walk back newest first. */
  readonly zoom: ChartZoom;
  /** The slots this chart shows and the slot the user clicked, which another chart's view follows. */
  readonly syncedView: SyncedView;
  private readonly onRefreshTheme: () => void;
  /** The drawings on the indicators' own panes. */
  readonly ownPanes: OwnPanePainter;
  /** The indicator the user has selected, if any: the chart selects one object at a time. */
  readonly indicatorSelection: IndicatorSelection;
  /** The indicators drawn on the price pane, each from the frames its producer hands over. */
  readonly indicatorLayer: IndicatorLayer;
  /** The indicators attached to the chart: each loads on a new history and follows the live bar. */
  readonly indicators: IndicatorRuntime;
  /** The layer, the runtime and the legend above, owned and torn down as one unit. */
  private readonly chartIndicators: ChartIndicators;
  onToolRelease?: () => void;
  /** A Shift press started a chart tool, so the app shows it as the active one. */
  onToolStart?: (toolId: string) => void;
  /** Whether a finished drawing keeps its tool active instead of returning to the pointer. */
  private staysInDrawingMode = false;
  /** Takes this chart's own dev test API out of the window's hooks; unset outside a DEV build. */
  private devTestApiHandle: DevTestApiHandle | undefined;

  /** The app's commands for the legend's row buttons; null while none is mounted. */
  setIndicatorCommands = (commands: IndicatorLegendCommands | null): void => this.chartIndicators.setCommands(commands);

  constructor(
    private readonly host: HTMLDivElement,
    private readonly overlayState: ChartOverlayState,
    options: ChartControllerOptions,
  ) {
    const { chart, candles, future } = createChartSurface(host);
    this.chart = chart;
    this.candles = candles;
    // The view and the tool set are built further down, so the pointer asks them only when it paints.
    this.pointer = new ChartPointer(host, {
      view: () => this.view,
      tools: () => this.tools,
      repaintOtherPanes: () => this.primitive.refreshOtherPanes(),
      crosshairStyle: () => this.crosshairStyle(),
      symbol: () => this.symbol,
      followSyncedTime: (timeSeconds) => this.chartIndicators.hoveredBar.showSyncedTime(timeSeconds),
    });
    this.data = new BarSeriesController(this.candles, this.chart);
    // Built before the history and the live bar it writes through: the wiring reads both on every seam.
    this.chartTypeBars = createChartTypeBars({
      port: options.chartTypeBars,
      history: () => this.history,
      liveBar: () => this.liveBars.liveBar,
      resetView: () => this.resetView(),
    });
    // The drawings are built further down, so the selection reaches them when it clears them, not before.
    const indicatorWiring = createChartIndicators(this.chart, host, this.data, this.candles, options, {
      clearDrawingSelection: () => this.drawings.clearSelection(),
      drawingSelected: () => this.drawings.selected() !== null,
      plotHoverChanged: (overPlot) => this.pointer.setOverPlot(overPlot),
      // The history is built below, so this seam reads it when the indicators change, long after that.
      attachedChanged: () => this.history.requestIfNeeded(),
      // The synced view is built below too, so this seam reads it when the user clicks, long after that.
      emptyPaneClicked: (slot) => this.syncedView.slotClicked(slot),
    });
    this.indicatorSelection = indicatorWiring.selection;
    this.chartIndicators = indicatorWiring.indicators;
    this.indicatorLayer = this.chartIndicators.layer;
    this.indicators = this.chartIndicators.runtime;
    // The magnet reads the indicator plots' values, so it is built after the layer that answers them.
    this.magnet = new DrawingMagnet(this.data, this.indicatorLayer);
    this.priceLines = new PriceLineController(this.candles, this.overlayState, this.priceTags);
    // The chart's trading marks write the overlay state the price lines read, so they follow those lines.
    this.tradingMarks = new TradingMarksDisplay({
      overlayState: this.overlayState,
      isRemoved: () => this.removed,
      displayChanged: () => this.tradingDisplayChanged(),
    });
    this.view = new ViewportController(this.chart, this.candles, future, this.data, () => this.removed);
    const parts = createChartPresentation({
      chart: this.chart,
      host,
      candles: this.candles,
      data: this.data,
      view: this.view,
      magnet: this.magnet,
      pointer: this.pointer,
      indicatorWiring,
      chartIndicators: this.chartIndicators,
      indicatorLayer: this.indicatorLayer,
      indicatorSelection: this.indicatorSelection,
      priceLines: this.priceLines,
      priceTags: this.priceTags,
      overlayState: this.overlayState,
      chartTypeBars: this.chartTypeBars,
      symbol: () => this.symbol,
      isRemoved: () => this.removed,
      repaint: () => this.refreshOverlays(),
      crosshairStyle: () => this.crosshairStyle(),
      newDrawingStarted: () => options.newDrawingStarted?.(),
      toolReleased: () => this.onToolRelease?.(),
      toolStarted: (toolId) => this.onToolStart?.(toolId),
      staysInDrawingMode: () => this.staysInDrawingMode,
      panesChanged: () => this.ownPanesChanged(),
      resetView: () => this.resetView(),
      barsChanged: (appended?: boolean) => this.afterBarsChanged(appended === false),
      liveBars: () => this.liveBars,
    });
    this.tools = parts.tools;
    this.ownPanes = parts.ownPanes;
    this.toolInput = parts.tools;
    this.drawings = parts.drawings;
    this.stacking = parts.stacking;
    this.history = parts.history;
    this.readouts = parts.readouts;
    this.footprints = parts.readouts.footprints;
    this.scaleControls = parts.scaleControls;
    this.scales = parts.scales;
    this.appearance = parts.appearance;
    this.liveBars = parts.liveBars;
    this.liveUpdates = createHiddenChartUpdates(this.liveBars, this.priceLines, this.scales);
    this.zoom = parts.zoom;
    this.syncedView = parts.syncedView;
    this.quoteOverlay = parts.quoteOverlay;
    this.onRefreshTheme = parts.refreshTheme;
    this.primitive = new WorkspacePrimitive(this, this.overlayState);
    [this.primitive, this.priceTags, this.pointer.labels].forEach((p) => this.candles.attachPrimitive(p));
    const canvasEvents = { resized: () => this.resize(), restored: () => this.refreshOverlays() };
    this.hostCanvases = new ChartHostCanvases(host, canvasEvents);
    this.resize();
    this.view.onViewportChanged = () => {
      this.history.requestIfNeeded();
      this.syncedView.viewportChanged();
    };
    this.view.onViewTaken = () => this.syncedView.viewTaken();
    this.view.start();
    // Last of the construction: a tool's `activate` may repaint, which reaches the
    // primitives and controllers built above.
    this.tools.activateDefaultTool();
    // The surface handles chartFactory built above are the controller's own, so its dev test API drives them.
    if (import.meta.env.DEV) {
      const { tools, pointer, view, data } = this;
      const labels = pointer.labels;
      this.devTestApiHandle = installChartDevTestApi(chart, candles, tools, labels, view, this, data);
    }
  }

  /**
   * Whether the chart is on screen; behind another tab it draws each bar once, when that bar closes.
   * The canvases are released while hidden and restored first on return, so a held bar that fails to
   * draw cannot leave the chart blank. The footprints held while the tab was hidden draw right after the
   * bars they belong to, in the same frame.
   */
  setVisible = (visible: boolean): void => {
    this.hostCanvases.setVisible(visible);
    this.liveUpdates.setVisible(visible);
    this.footprints.setVisible(visible);
    this.devTestApiHandle?.setVisible(visible);
  };
  /**
   * Set by the session hook: request a page of bars strictly older than this epoch-millisecond boundary.
   * The hook owns the request; the chart only decides that the user revealed a gap worth filling.
   */
  get onOlderHistoryNeeded(): ((beforeMs: number) => void) | undefined {
    return this.history.onOlderHistoryNeeded;
  }

  set onOlderHistoryNeeded(callback: ((beforeMs: number) => void) | undefined) {
    this.history.onOlderHistoryNeeded = callback;
  }

  /**
   * Replaces the whole series. Returns whether a requested viewport was carried
   * over; the caller resets to the default end anchor when it was not, so the
   * pane never keeps a range from a series of a different shape. Timeframe
   * changes can retain the bars-from-end position; other replacements reset.
   *
   * While a chart type is the bar style, the candles are kept and the bars the
   * chart draws are the ones the chart type makes of them, which arrive later.
   */
  replaceHistory(candles: readonly Candle[], options: ReplaceHistoryOptions = {}): boolean {
    this.liveUpdates.discardCandle();
    const viewportMode = options.viewportMode ?? HistoryViewportMode.Reset;
    // Steps taken over the bars of one timeframe frame slots of that timeframe; another one's are gone with it.
    if (options.timeframe !== undefined && options.timeframe !== this.data.timeframe) {
      this.zoom.clear();
    }
    if (this.chartTypeBars.replace(candles, { timeframe: options.timeframe, viewportMode })) {
      return false;
    }
    return this.history.replace(candles, options);
  }

  updateCandle = (candle: Candle): void => this.liveUpdates.candle(candle);

  candleUpdateCount = (): number => this.liveBars.updateCount();

  /**
   * Puts the pane back to its end anchor. The reset fits the scale to the data it now shows (see resetToEnd)
   * but leaves the auto scale option where the user put it: it also runs on every selection change, and a scale
   * that started following each tick there would rescale the pane under the pointer. resetChartView is the
   * reset the user asks for.
   */
  resetView(): void {
    if (!this.data.bars.length || this.removed) {
      return;
    }
    // A reset is the view the user asked for as the new starting point, so no step may lead back past it.
    this.zoom.clear();
    this.view.resetToEnd();
    this.view.clearRetainedPrices();
    this.scaleControls.sync();
    // A reset returns the default zoom, which leaves the footprint style's columns too narrow to read.
    this.readouts.ensureFootprintRoom();
    this.syncedView.barsChanged();
  }

  /**
   * The chart menu's Reset chart view: the pane back to the end anchor with the default zoom, and every
   * price scale back to fitting the bars it shows by itself, which is the view a chart opens on.
   */
  resetChartView(): void {
    // The user asked for another view, so whatever view another chart asked for stops being followed.
    this.syncedView.viewTaken();
    this.scales.fitAllPanes();
    this.resetView();
  }

  /** Asks for one older page now; the idle prefetch calls it, the scroll path gates it on a gap or a warm-up. */
  prefetchOlderHistory = (): void => this.history.prefetchOlder();

  /**
   * Asks for one older page while the pane still shows empty space before its oldest bar, which a draw that
   * filled only part of the screen leaves, or while too few bars lie there for the attached indicators to warm
   * up over. The pane answers the range its queued write will produce, so the gap is read exactly as the bars
   * just handed over lay it out.
   * A chart type that drew no bar yet asks too: only older bars can form its first one.
   */
  requestOlderIfNeeded = (): void =>
    this.chartTypeBars.drewNoBars ? this.history.prefetchOlder() : this.history.requestIfNeeded();

  /** Bars the pane lacks before its first visible bar for the attached indicators to warm up over. */
  olderBarsMissing = (): number => this.history.olderBarsMissing();

  /** The base bars that draw about `bars` of the chart's own: a chart type draws a bar from several of them. */
  baseBarsFor = (bars: number): number => this.chartTypeBars.baseBarsFor(bars);

  /** The newest of the chart's own candles, at most `limit`, copied. */
  newestCandles = (limit: number): readonly Candle[] => {
    this.liveUpdates.catchUpBars();
    return this.chartTypeBars.newestCandles(limit);
  };

  /** Calls back once the bars handed over last are on screen, which a chart type computes first. */
  afterBarsDrawn = (callback: () => void): void => this.chartTypeBars.afterBarsDrawn(callback);

  /** Bars the first history request should ask for, given the pane as measured now. */
  initialHistoryBars = (): number => this.history.initialBars();

  /**
   * Prepends a page of older bars and re-anchors the pane so the visible bars do
   * not move. `complete` is the broker's own end-of-history signal.
   *
   * While a chart type is the bar style the page holds base candles, which the
   * chart type asks for the bars of instead of prepending them itself.
   */
  appendOlderHistory(candles: readonly Candle[], complete: boolean): void {
    if (this.chartTypeBars.prepend(candles, complete)) {
      return;
    }
    this.history.appendOlder(candles, complete);
  }

  setSymbol(symbol: string): void {
    if (symbol !== this.symbol) {
      this.scales.changeSymbolTag(symbol);
      // The other instrument's bars are another set of slots: the steps taken over these stay behind.
      this.zoom.clear();
    }
    this.symbol = symbol;
    this.readouts.refresh();
    this.scales.syncCountdown();
  }
  setPricePrecision(digits: number): void {
    if (this.data.setPrecision(digits)) {
      this.readouts.refresh();
    }
  }
  /** The symbol's tick size, which a range bar's countdown measures the newest bar's span in ticks with. */
  setTickSize = (tickSize: number | undefined): void => this.readouts.setTickSize(tickSize);
  /** Shows every bar in `zone`'s wall clock; broker time until the broker offset is known. */
  setTimeZone = (zone: string, brokerUtcOffsetMinutes: number | null): void =>
    this.readouts.setTimeZone(zone, brokerUtcOffsetMinutes);
  /**
   * Draws the chart's bar style: the candles on the anchor, or a series of its own for every other style. A
   * chart type also asks for the bars it draws from the candles the chart holds, or brings them back when a
   * standard style replaces it.
   */
  setBarStyle(appearance: BarStyleAppearance): void {
    if (!this.removed) {
      this.data.setBarStyle(appearance);
      // The footprint style zooms the pane in for the room its columns need, and back out when it is left.
      this.readouts.followBarStyle(appearance);
      this.chartTypeBars.setAppearance(appearance);
      this.afterBarsChanged();
    }
  }
  /**
   * Hides the price bars from the chart, or shows them again, as the object tree's bars row asks: the
   * candles, or the series that draws another bar style, stop painting while the drawings and the
   * indicators keep drawing.
   */
  setPriceBarsHidden(hidden: boolean): void {
    if (!this.removed) {
      this.data.setBarsHidden(hidden);
      this.footprints.setBarsHidden(hidden);
    }
  }
  /**
   * Paints the chart itself with the Canvas tab's settings: background, both grids, scale text and
   * lines, price margins and the empty bars to the right of the last one.
   */
  setChartAppearance(appearance: ChartAppearance): void {
    if (!this.removed && this.appearance.apply(appearance)) {
      this.readouts.refresh();
      this.refreshOverlays();
    }
  }
  /**
   * Applies the chart's scales and lines: how the A/L row reaches the screen, the price scale's shape
   * and its symbol tag, whether the countdown tag is drawn, what the Bid/Ask quote draws of itself, and
   * how the axis, the pointer and the footer write time.
   */
  setScalesAppearance = (appearance: ChartScalesAppearance): void => this.scales.applyAppearance(appearance);
  /** Tells the chart whether the candles on screen are built from the last traded price, which only the app knows. */
  setCandlesFollowLast = (follows: boolean): void => this.scales.setCandlesFollowLast(follows);
  /** Sets what the chart shows of the account's trading, which the Trading tab of the settings chooses. */
  setTradingDisplayOptions = (options: TradingDisplayOptions): void => this.tradingMarks.setOptions(options);
  /** Hides or shows every trading mark at once, leaving the settings' own positions and orders switch as it was. */
  setTradingMarksHidden = (hidden: boolean): void => this.tradingMarks.setMarksHidden(hidden);
  /** What the chart draws of its scales and lines, read back from the collaborators that own each part. */
  scalesState = (): ChartScalesState => this.scales.drawnState();
  /** The real Bid and Ask and where the chart draws them, which the dev test hook reads back. */
  readonly quotePrices = () => this.priceLines.quotePrices();
  /** The OHLC line and the indicator rows that the settings dialog's Status line tab controls. */
  statusLine = (): ChartStatusLine => this.readouts.statusLine();
  /** The price scale as it is drawn now: whether it fits the data itself, its spacing and its direction. */
  priceScaleState = (): PriceScaleState => this.scales.priceScaleState();
  /** Fits the price scale to the data it shows, or stops it doing so. */
  setAutoScale = (on: boolean): void => this.scales.setAutoScale(on);
  /** The colour, dash and thickness of the pointer's crosshair lines, which every tool draws the pointer with. */
  crosshairStyle = (): ChartSizedLineAppearance => this.appearance.crosshairStyle();
  /** UTC now as the broker's ticks tell it; the desktop clock until a live tick and the broker's offset are known. */
  clockNowMs = (): number => this.readouts.clockNowMs();
  getData = (): readonly RenderBar[] => this.data.bars;
  /** The bar facts a time scale, a slot or a preview date is read against: the bars, their timeframe and the last one. */
  get timeModel(): TimeModel {
    return this.data;
  }
  refreshOverlays(): void {
    if (!this.removed) {
      this.scales.resyncAxis();
      this.stacking.refresh();
      this.primitive.refresh();
      this.quoteOverlay.schedulePaint();
    }
  }
  /** Re-applies theme-sensitive palette colors across chart overlays, masks, and axis primitives. */
  refreshTheme = (): void => this.onRefreshTheme();
  /**
   * Applies one live quote. The broker clock stamps it the moment it arrives, visible or hidden,
   * because the clock counts from then; the prices draw at once while visible, and a hidden chart
   * holds only the newest.
   */
  applyQuote = (prices: QuotePrices, quote?: QuoteSnapshot): void => {
    if (quote) {
      this.readouts.setQuoteClock(quote);
    }
    this.liveUpdates.quote({ ...prices, clockMoved: quote !== undefined });
  };
  /** The quote's prices alone, on the same hot path as applyQuote: an unchanged pair repaints nothing. */
  setBidAskPrices = (ask?: number, bid?: number): void => this.applyQuote({ ask, bid });
  setQuoteClock(quote?: QuoteSnapshot): void {
    this.readouts.setQuoteClock(quote);
    this.scales.syncCountdown();
  }
  /** Hands the open market's server time to the countdown clock, which syncs the tag itself. */
  setOpenMarketClock = (clock: BrokerQuote | undefined): void => this.readouts.setOpenMarketClock(clock);
  setCountdownPending = (pending: boolean): void => this.readouts.setCountdownPending(pending);
  visibleRange = (): { from: number; to: number } | null => this.view.visibleRange();
  diagnosticViewport = (): DiagnosticViewport => this.view.diagnosticViewport();

  /**
   * Sizes the chart to its host and re-measures the pane the tools hit-test against. The native resize retains
   * bar spacing and right offset, and forcing a paint updates pane dimensions before the helper time series is
   * extended; the crosshair tool rejects pointer positions outside the pane, so the bounds are measured here
   * rather than waiting for the next overlay paint.
   */
  resize(): void {
    if (!this.removed) {
      const spacing = this.chart.timeScale().options().barSpacing;
      const { width, height } = this.host.getBoundingClientRect();
      this.chart.resize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), true);
      this.view.measurePane();
      this.view.ensureFuture(spacing);
      this.refreshOverlays();
      // A pane of another size shows other slots, so a range another chart asked for is framed again.
      this.syncedView.barsChanged();
    }
  }

  viewport = (): RenderViewport => this.view.viewport();

  timeToX = (timeMs: number): number => this.view.timeToX(timeMs);
  /** Paints the tools' layers and then the synced crosshair's lines on the canvas a layer asks for. */
  drawTools = (target: ChartDrawTarget): void => {
    this.tools.draw(target);
    this.pointer.drawSyncedLines(target);
  };
  /** The drawings each host series paints, bottom first, and the place the pane gives that series. */
  drawingHostOrders = (): readonly DrawingHostOrder[] => this.stacking.drawingHostOrders();
  /**
   * Whether a finished drawing keeps its tool active instead of returning to the pointer, as the rail's
   * stay-in-drawing switch asks: while it is on, the host's return to the default tool does nothing.
   */
  setStaysInDrawingMode = (stays: boolean): void => {
    this.staysInDrawingMode = stays;
  };
  resetTools(reason: ChartToolResetReason): void {
    this.tools.resetTools(reason);
    // The reset removes every drawing from the chart without a save, so only the list readers hear it.
    this.drawings.drawingsReplaced();
  }

  /** Whether the shown symbol's market is open, as the legend's dot reports it. */
  setMarketStatus = (status: MarketStatus, label: string): void => this.readouts.setMarketStatus(status, label);

  setConnectionStatus(state: BridgeState, identity = ''): void {
    this.readouts.setConnection(state, identity);
    this.scales.syncCountdown();
  }
  destroy(): void {
    if (this.removed) {
      return;
    }
    this.removed = true;
    this.tools.disposeTools();
    this.view.destroy();
    [this.hostCanvases, this.liveBars, this.readouts, this.scaleControls].forEach((part) => part.destroy());
    [this.pointer.labels, this.priceTags, this.primitive].forEach((p) => this.candles.detachPrimitive(p));
    [this.stacking, this.chartIndicators, this.chartTypeBars, this.data].forEach((part) => part.destroy());
    detachQuoteOverlay(this.quoteOverlay, { priceLines: this.priceLines, priceTags: this.priceTags });
    this.chart.remove();
    this.devTestApiHandle?.remove();
    releaseHitAreas(this.overlayState);
  }

  /** Shows a changed trading display: the price lines take the new width first, then the overlays repaint. */
  private tradingDisplayChanged(): void {
    this.priceLines.sync();
    this.refreshOverlays();
  }

  /** Tells the tools that a pane holding drawings came or went, and repaints what the chart shows of them. */
  private ownPanesChanged(): void {
    if (this.removed) {
      return;
    }
    this.tools.panesChanged();
    this.footprints.fitTable();
    this.refreshOverlays();
  }

  /** Brings everything that reads the bars up to date; an in-place tick leaves the overlays' layout alone. */
  private afterBarsChanged(liveInPlace = false): void {
    this.priceLines.setDrawnClose(this.data.drawnQuoteClose());
    this.readouts.barsChanged();
    if (!liveInPlace) {
      this.refreshOverlays();
    }
    this.scales.syncCountdown();
    this.tools.barsChanged();
  }
}
