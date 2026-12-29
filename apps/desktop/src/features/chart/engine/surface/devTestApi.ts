import {
  ColorType,
  type Background,
  type CandlestickData,
  type GridLineOptions,
  type IChartApi,
  type ISeriesApi,
  type LineStyle,
  type Time,
  type WhitespaceData,
} from 'lightweight-charts';
import type { ChartDrawings, ShownDrawingSettings } from '../drawings/chartDrawings';
import type { ChartDrawingRecord, ChartDrawingSelection } from '../drawings/drawingRecord';
import type { RenderBar } from '../bars/renderBar';
import { candleSeriesColors, type CandlePointColors } from '../bars/candleAppearance';
import type { BarStyleSeriesState } from '../barStyle/barStyleSeries';
import type { FootprintTablePaneState } from '../barStyle/volumeFootprint/footprintTablePane';
import type { PointerReadout } from '../legend/pointerReadoutPrimitive';
import {
  readPaneScale,
  readPriceScale,
  type PaneScaleReading,
  type PriceScaleReading,
} from '../priceScale/priceScaleReadings';
import type { QuotePrices } from '../quotes/drawnQuote';
import type { ChartSizedLineAppearance } from './chartAppearance';
import type { ChartFootprintView } from './chartFootprintView';
import type { RenderViewport } from './overlayRenderer';
import type { ChartScalesState } from './chartScalesAppearance';
import type { DrawingHostOrder } from './pricePaneStacking';
import type { ChartIndicatorPane } from '../indicators/indicatorContract';
import type { IndicatorFrame } from '../indicators/indicatorFrame';
import type { IndicatorLayer } from '../indicators/indicatorLayer';
import type { IndicatorLayerState } from '../indicators/indicatorLayerState';
import type { AttachedIndicatorState, IndicatorRuntime } from '../indicators/indicatorRuntime';
import type { IndicatorSelection } from '../indicators/indicatorSelection';
import type { ChartZoom, ChartZoomFrame } from '../viewport/chartZoom';
import { clearViewportChangeLog, viewportChangeLog, type ViewportChangeRecord } from '../viewport/viewportDiagnostics';

/** One candle's time with the colours it overrides the series with, as a plain copy. */
interface CandlePointState extends CandlePointColors {
  readonly time: number;
}

/** One candle series as the test hook shows it: its colour options and its points' colours. */
interface CandleSeriesState {
  readonly colors: ReturnType<typeof candleSeriesColors>;
  readonly points: CandlePointState[];
}

/** The chart's background as the library reports it: one colour, or the two ends of a gradient. */
interface ChartBackgroundState {
  readonly type: ColorType;
  readonly color?: string;
  readonly topColor?: string;
  readonly bottomColor?: string;
}

/** One of the chart's grid lines, as the library holds it. */
interface ChartGridLineState {
  readonly visible: boolean;
  readonly color: string;
  readonly style: LineStyle;
}

/** What the Canvas tab sets, read back from the chart options and the controllers that own the rest. */
export interface ChartAppearanceState {
  readonly layout: {
    readonly background: ChartBackgroundState;
    readonly textColor: string;
    readonly fontSize: number;
  };
  readonly grid: {
    readonly vertLines: ChartGridLineState;
    readonly horzLines: ChartGridLineState;
  };
  readonly rightPriceScaleBorder: string;
  readonly timeScaleBorder: string;
  readonly scaleMargins: { readonly top: number; readonly bottom: number };
  readonly rightMarginBars: number;
  readonly crosshair: ChartSizedLineAppearance;
}

/**
 * The development-only test hook the e2e suite drives (see e2e/README.md).
 *
 * Every member is an arrow accessor rather than a method reference, so each call
 * reads live chart state, and every value it returns is a primitive, a plain
 * copy or a chart-library scalar — never a chart-library object.
 *
 * `import.meta.env.DEV` gates the install at its call site in ChartController, so
 * a production bundle contains none of this. `tool(id)` hands back the tool's own
 * `testApi()`, so a tool's test surface lives with the tool, not here.
 */
export interface DevTestApi {
  data(): readonly RenderBar[];
  /** The anchor candle series' colours and per-point colours, as plain copies. */
  candles(): CandleSeriesState;
  /**
   * The bar style series: the style it draws, the library series type drawing it (null while the
   * anchor paints the candles), the options it was given, its points and how often it wrote them,
   * all as plain copies.
   */
  barStyle(): BarStyleSeriesState;
  /**
   * The footprint summary table as the test hook shows it: its pane, its rows and each visible
   * column's text; null while the table is hidden.
   */
  summaryTable(): FootprintTablePaneState | null;
  visibleRange(): { from: number; to: number } | null;
  scrollToRange(range: { from: number; to: number }): void;
  /** Frames the pane's slot edges and holds the frame's prices on the frame's own pane. */
  zoomTo(frame: ChartZoomFrame): void;
  /** Puts the last zoom step back: its time view and its price scale. */
  zoomOut(): void;
  /** Whether a zoom step is left to put back. */
  canZoomOut(): boolean;
  /** Every recent write to the time scale with the view before and after it, oldest first. */
  viewportChanges(): ViewportChangeRecord[];
  clearViewportChanges(): void;
  timeToX(timeMs: number): number;
  /** The price's y in the price pane, in host CSS px; NaN while the price has no coordinate there. */
  priceToY(price: number): number;
  tool(id: string): unknown;
  /** Every drawing the tools hold, in registry order, each stamped with its tool id. */
  drawings(): ChartDrawingRecord[];
  /**
   * The settings each drawing is shown with, a settings dialog's preview included, in the chart's order.
   * `drawings` keeps the saved records, so a preview shows up here and never there.
   */
  shownDrawingSettings(): ShownDrawingSettings[];
  /** The drawing the user has selected and whether it is locked; null when none. */
  selectedDrawing(): ChartDrawingSelection | null;
  /** The indicator the user has selected, which the object tree and the legend mark; null when none. */
  selectedIndicator(): string | null;
  /** The pointer's time/price labels, shown for every tool; null while no pointer is over the pane. */
  pointerReadout(): PointerReadout | null;
  /** What the Canvas tab sets: the chart's own paint, its margins and the crosshair. */
  appearance(): ChartAppearanceState;
  /** A chart-wide option as the chart holds it, for a case that proves how the pane is configured. */
  chartOption(name: 'hoveredSeriesOnTop'): boolean;
  /** What the scales settings set: the A/L row, the scale's shape and symbol tag, the countdown and the labels. */
  scales(): ChartScalesState;
  /** The real Bid and Ask and where the chart draws them, which a Heikin Ashi chart moves onto its own close. */
  quotePrices(): { real: QuotePrices; drawn: QuotePrices };
  /** Every indicator the display layer draws, in the order it was shown, as plain copies of its lines. */
  indicators(): IndicatorLayerState[];
  /** How many panes the chart has, the price pane included. */
  paneCount(): number;
  /** Pane `index`'s own right scale as plain values; null when the chart has no such pane. */
  paneScale(index: number): PaneScaleReading | null;
  /** The series types the price pane holds, in draw order, so a test can prove which series exist. */
  priceSeriesTypes(): string[];
  /** The drawings each host series of the price pane paints, bottom first, and the place of that series. */
  drawingHosts(): readonly DrawingHostOrder[];
  /** Draws a whole frame for indicator `id` in `pane`, replacing what it drew. */
  showIndicatorFrame(id: string, frame: IndicatorFrame, pane?: ChartIndicatorPane): void;
  /** Applies a live frame (the closed and the forming bar) to indicator `id`. */
  updateIndicatorFrame(id: string, frame: IndicatorFrame): void;
  removeIndicator(id: string): void;
  /** Hides or shows the frame indicator `id`, as switching the indicator itself off does. */
  setIndicatorFrameHidden(id: string, hidden: boolean): void;
  /** Attaches the registered indicator `definitionId` as `instanceId`; false when no such indicator exists. */
  attachIndicator(
    instanceId: string,
    definitionId: string,
    settings?: Readonly<Record<string, number | boolean | string>>,
  ): boolean;
  detachIndicator(instanceId: string): void;
  /** Hides or shows the attached indicator `instanceId`. */
  setIndicatorHidden(instanceId: string, hidden: boolean): void;
  setIndicatorSettings(instanceId: string, settings: Readonly<Record<string, number | boolean | string>>): void;
  /** Every attached indicator, in attach order, with its resolved settings, as plain copies. */
  attachedIndicators(): AttachedIndicatorState[];
  priceScale(): PriceScaleReading;
  /** Number of `ChartController.updateCandle` calls handled on this controller. */
  candleUpdateCount(): number;
}

type DevWindow = { __chartTest?: DevTestApi; __chartTests?: DevTestApi[]; __viewportLog?: () => void };

/** Controls the visibility and removal of one chart controller's dev test hook. */
export interface DevTestApiHandle {
  remove(): void;
  setVisible(visible: boolean): void;
}

interface InstalledDevApi {
  readonly api: DevTestApi;
  visible: boolean;
}

const installedDevApis: InstalledDevApi[] = [];

function describeChange({ caller, atMs, before, after }: ViewportChangeRecord) {
  const edge = (range: ViewportChangeRecord['before']['range']) => (range ? `${range.from}..${range.to}` : 'none');
  return {
    caller,
    time: new Date(atMs).toISOString(),
    before: edge(before.range),
    after: edge(after.range),
    bars: after.barCount,
    helperPoints: after.futureCount,
    barSpacing: after.barSpacing,
    following: `${before.following} -> ${after.following}`,
  };
}

/** The colour options of a candle series, copied out of the library's own options object. */
function candleColorsOf(candles: ISeriesApi<'Candlestick'>): ReturnType<typeof candleSeriesColors> {
  const options = candles.options();
  return {
    upColor: options.upColor,
    downColor: options.downColor,
    borderVisible: options.borderVisible,
    borderUpColor: options.borderUpColor,
    borderDownColor: options.borderDownColor,
    wickVisible: options.wickVisible,
    wickUpColor: options.wickUpColor,
    wickDownColor: options.wickDownColor,
  };
}

/** The seconds of a point's time; the candle series only ever holds `UTCTimestamp` values. */
function pointTimeSeconds(time: Time): number {
  return typeof time === 'number' ? time : Number.NaN;
}

/** Whitespace points carry a time only, so a close marks a real candle. */
function isCandlestickPoint(point: CandlestickData<Time> | WhitespaceData<Time>): point is CandlestickData<Time> {
  return 'close' in point;
}

function candlePointState(point: CandlestickData<Time>): CandlePointState {
  return {
    time: pointTimeSeconds(point.time),
    color: point.color,
    borderColor: point.borderColor,
    wickColor: point.wickColor,
  };
}

/** The candle series' colours and per-point colours, read back from the series itself. */
function readCandleSeriesState(candles: ISeriesApi<'Candlestick'>): CandleSeriesState {
  return { colors: candleColorsOf(candles), points: candles.data().filter(isCandlestickPoint).map(candlePointState) };
}

/**
 * The live readings the surface already publishes; the hook reads them through these.
 */
interface DevTestReadings {
  readonly drawings: ChartDrawings;
  readonly indicatorLayer: IndicatorLayer;
  readonly indicatorSelection: IndicatorSelection;
  readonly indicators: IndicatorRuntime;
  readonly footprints: Pick<ChartFootprintView, 'summaryTable'>;
  readonly zoom: ChartZoom;
  getData(): readonly RenderBar[];
  visibleRange(): { from: number; to: number } | null;
  timeToX(timeMs: number): number;
  viewport(): RenderViewport;
  drawingHostOrders(): readonly DrawingHostOrder[];
  crosshairStyle(): ChartSizedLineAppearance;
  scalesState(): ChartScalesState;
  quotePrices(): { real: QuotePrices; drawn: QuotePrices };
  candleUpdateCount(): number;
}

/** The tool test surfaces the hook hands back per tool id. */
interface DevTestToolSurfaces {
  toolTestApi(id: string): unknown;
}

/** The pointer's time/price labels, which every tool shows while a pointer is over the pane. */
interface DevTestPointerReadout {
  readout(): PointerReadout | null;
}

/** The empty bars kept to the right of the last bar, which the Canvas tab sets. */
interface DevTestPaneMargins {
  rightMarginBars(): number;
}

/** The series that draws every bar style but candles, which the Bar styles settings set. */
interface DevTestBarStyle {
  barStyleState(): BarStyleSeriesState;
}

/** The chart's background copied out of the library's own option, whichever kind it is. */
function backgroundState(background: Background): ChartBackgroundState {
  if (background.type === ColorType.VerticalGradient) {
    return { type: background.type, topColor: background.topColor, bottomColor: background.bottomColor };
  }
  return { type: background.type, color: background.color };
}

function gridLineState({ visible, color, style }: GridLineOptions): ChartGridLineState {
  return { visible, color, style };
}

interface AppearanceSources {
  readonly chart: IChartApi;
  readonly rightMarginBars: () => number;
  readonly crosshairStyle: () => ChartSizedLineAppearance;
}

/** The chart's own paint and margins, read back from the options and the controllers that own them. */
function appearanceState({ chart, rightMarginBars, crosshairStyle }: AppearanceSources): ChartAppearanceState {
  const options = chart.options();
  const margins = chart.priceScale('right').options().scaleMargins;
  const crosshair = crosshairStyle();
  return {
    layout: {
      background: backgroundState(options.layout.background),
      textColor: options.layout.textColor,
      fontSize: options.layout.fontSize,
    },
    grid: {
      vertLines: gridLineState(options.grid.vertLines),
      horzLines: gridLineState(options.grid.horzLines),
    },
    rightPriceScaleBorder: options.rightPriceScale.borderColor,
    timeScaleBorder: options.timeScale.borderColor,
    scaleMargins: { top: margins.top, bottom: margins.bottom },
    rightMarginBars: rightMarginBars(),
    crosshair: { color: crosshair.color, style: crosshair.style, width: crosshair.width },
  };
}

/**
 * Installs the dev hook from the surface's own handles, so the controller's constructor keeps one
 * call instead of the source wiring. DEV-gated at that call site. `__chartTests` lists the live
 * charts' APIs in creation order, `__chartTest` is the newest of them, and the returned function
 * takes this chart's own API away again.
 */
export function installChartDevTestApi(
  chart: IChartApi,
  candles: ISeriesApi<'Candlestick'>,
  tools: DevTestToolSurfaces,
  pointerReadout: DevTestPointerReadout,
  pane: DevTestPaneMargins,
  readings: DevTestReadings,
  barStyle: DevTestBarStyle,
): DevTestApiHandle {
  const api: DevTestApi = {
    data: () => readings.getData().map((bar) => ({ ...bar })),
    candles: () => readCandleSeriesState(candles),
    barStyle: () => barStyle.barStyleState(),
    summaryTable: () => readings.footprints.summaryTable(),
    visibleRange: () => readings.visibleRange(),
    scrollToRange: (range) => chart.timeScale().setVisibleLogicalRange(range),
    zoomTo: (frame) => readings.zoom.zoomTo(frame),
    zoomOut: () => readings.zoom.zoomOut(),
    canZoomOut: () => readings.zoom.canZoomOut(),
    viewportChanges: viewportChangeLog,
    clearViewportChanges: clearViewportChangeLog,
    timeToX: (timeMs) => readings.timeToX(timeMs),
    priceToY: (price) => readings.viewport().priceToY(price),
    tool: (id) => tools.toolTestApi(id),
    drawings: () => readings.drawings.exportRecords(),
    shownDrawingSettings: () => readings.drawings.shownDrawingSettings(),
    selectedDrawing: () => readings.drawings.selected(),
    selectedIndicator: () => readings.indicatorSelection.selected(),
    pointerReadout: () => pointerReadout.readout(),
    appearance: () =>
      appearanceState({
        chart,
        rightMarginBars: () => pane.rightMarginBars(),
        crosshairStyle: () => readings.crosshairStyle(),
      }),
    chartOption: (name) => chart.options()[name],
    scales: () => readings.scalesState(),
    quotePrices: () => readings.quotePrices(),
    indicators: () => readings.indicatorLayer.state(),
    paneCount: () => chart.panes().length,
    paneScale: (index) => readPaneScale(chart, index),
    priceSeriesTypes: () =>
      chart
        .panes()[0]
        ?.getSeries()
        .map((series) => series.seriesType()) ?? [],
    drawingHosts: () => readings.drawingHostOrders(),
    showIndicatorFrame: (id, frame, pane) => readings.indicatorLayer.show(id, frame, pane),
    updateIndicatorFrame: (id, frame) => readings.indicatorLayer.update(id, frame),
    removeIndicator: (id) => readings.indicatorLayer.remove(id),
    setIndicatorFrameHidden: (id, hidden) => readings.indicatorLayer.setHidden(id, hidden),
    attachIndicator: (instanceId, definitionId, settings) =>
      readings.indicators.attach(instanceId, definitionId, settings),
    detachIndicator: (instanceId) => readings.indicators.detach(instanceId),
    setIndicatorHidden: (instanceId, hidden) => readings.indicators.setHidden(instanceId, hidden),
    setIndicatorSettings: (instanceId, settings) => readings.indicators.setSettings(instanceId, settings),
    attachedIndicators: () => readings.indicators.attachedState(),
    priceScale: () => readPriceScale(chart),
    candleUpdateCount: () => readings.candleUpdateCount(),
  };
  const entry: InstalledDevApi = { api, visible: true };
  installedDevApis.push(entry);
  publishVisibleDevApis();
  return {
    remove: () => removeDevTestApi(entry),
    setVisible: (visible: boolean) => {
      if (entry.visible === visible) {
        return;
      }
      entry.visible = visible;
      publishVisibleDevApis();
    },
  };
}

/** Console helper for diagnosing a view that moved on its own: __viewportLog(). */
function installViewportLog(api: DevTestApi): void {
  (window as unknown as DevWindow).__viewportLog = () => console.table(api.viewportChanges().map(describeChange));
}

function publishVisibleDevApis(): void {
  const devWindow = window as unknown as DevWindow;
  const visible = installedDevApis.filter((installed) => installed.visible).map((installed) => installed.api);
  const newest = visible[visible.length - 1];
  if (newest === undefined) {
    delete devWindow.__chartTests;
    delete devWindow.__chartTest;
    delete devWindow.__viewportLog;
    return;
  }
  devWindow.__chartTests = visible;
  devWindow.__chartTest = newest;
  installViewportLog(newest);
}

/** Takes one chart's own API out of the dev hooks and republishes the remaining visible charts. */
function removeDevTestApi(entry: InstalledDevApi): void {
  const index = installedDevApis.indexOf(entry);
  if (index >= 0) {
    installedDevApis.splice(index, 1);
  }
  publishVisibleDevApis();
}
