import {
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesPrimitive,
  type PriceFormat,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import type { ChartIndicatorPane } from './indicatorContract';
import { IndicatorFillPrimitive } from './indicatorFillPrimitive';
import type { IndicatorFill, IndicatorFrame, IndicatorLevel } from './indicatorFrame';
import { frameLookKey } from './indicatorFrameLook';
import {
  fillStateOf,
  legendValueOf,
  levelStateOf,
  type IndicatorLayerState,
  type IndicatorLegendValue,
  type IndicatorPaneHeight,
} from './indicatorLayerState';
import { createLevelLines, removeLevelLines, setLevelLinesHidden } from './indicatorLevels';
import type { IndicatorOwnPane, OwnPaneHooks } from './indicatorOwnPanes';
import {
  PRICE_PANE_INDEX,
  addOwnPane,
  paneIndexOf,
  pricePaneStretchFactor,
  removeOwnPane,
  type OwnPane,
} from './indicatorPanes';
import { drawnPaneOf, pickIndicatorAt } from './indicatorPick';
import {
  addPlotSeries,
  fitScaleToLevels,
  isHistogramPlotSeries,
  removePlotSeries,
  setPlotSeriesHandles,
  setPlotSeriesHidden,
} from './indicatorPlotSeries';
import { plotStateOf } from './indicatorPlotState';
import type { IndicatorPlotSeries } from './indicatorPlotStyles';
import type { PanePoint } from './indicatorPanePoint';
import { lastTimeOf, pointOf, pointsOf, timeOf } from './indicatorPoints';
import { applyPlotScaleMargins } from './indicatorScaleFit';
import { OwnPaneLayout, type OwnPanePlacement } from './ownPaneLayout';
import { OPENING_OWN_PANE_SCALE, readOwnPaneScale, restoreOwnPaneScale } from './ownPaneScale';

/** The height every price-pane indicator paints at, by instance id. */
export type IndicatorZOrders = ReadonlyMap<string, number>;

/**
 * One layer of the price pane's paint order: an indicator, which paints its plots, or a series the pane places
 * directly, such as an empty series the drawings paint from.
 */
export type PricePaneLayer =
  | { readonly kind: 'indicator'; readonly instanceId: string }
  | { readonly kind: 'series'; readonly series: ISeriesApi<SeriesType> };

/**
 * The price pane's paint order: the layers topmost first, and how many of the leading ones paint over the price bars.
 * The rest paint under the candles, which is the side the object tree's bars row gives them.
 */
export interface PricePaneLayerOrder {
  readonly topFirst: readonly PricePaneLayer[];
  readonly aboveBars: number;
}

/** What a caller says about drawing a frame, beyond the frame itself. */
export interface IndicatorShowOptions {
  /** Whether each visible plot writes its last value on the price scale. */
  readonly priceLabelsVisible: boolean;
  /** The height an own pane was saved with, relative to the price pane; a pane already held keeps its own. */
  readonly paneHeight?: number;
}

/** A caller that says nothing about a frame gets no price labels, the default the labels switch carries. */
const DEFAULT_SHOW_OPTIONS: IndicatorShowOptions = { priceLabelsVisible: false };

/**
 * What the layer holds for one shown indicator: one series per plot, the lines and fills the frame
 * added to them, the titles and the switch of each plot it was shown with, the pane of its own it
 * keeps while it is shown, and the decimals it writes its values with.
 */
interface Shown {
  series: IndicatorPlotSeries[];
  titles: string[];
  plotVisible: boolean[];
  lastTimeSeconds: number | null;
  hidden: boolean;
  levels: readonly IndicatorLevel[];
  levelLines: IPriceLine[];
  fills: readonly IndicatorFill[];
  fillPrimitive: IndicatorFillPrimitive | null;
  axisPrimitive: ISeriesPrimitive<Time> | null;
  ownPane: OwnPane | null;
  precision: number | null;
  /** What the frame draws beyond its bars, which decides whether a later frame can keep these series. */
  lookKey: string;
}

/**
 * The series the levels and the fill hang on: the first line plot, or the first series when every
 * plot draws columns. A switched-off histogram hides its whole series, so a level hung on it would
 * go with the columns.
 */
function hostSeriesOf(series: readonly IndicatorPlotSeries[]): IndicatorPlotSeries | undefined {
  return series.find((plotSeries) => !isHistogramPlotSeries(plotSeries)) ?? series[0];
}

/**
 * The order that puts a series over every other one in its pane. The library clamps an order past the end of
 * the pane's series, so a plot never has to know how many series its pane holds.
 */
const TOP_PAINT_ORDER = Number.MAX_SAFE_INTEGER;

/** The order that puts a series under every other one in its pane, which draws it under the candles. */
const BOTTOM_PAINT_ORDER = 0;

/** The heights the layer starts on: none listed, so every plot keeps the place the chart gave it. */
const EMPTY_Z_ORDERS: IndicatorZOrders = new Map();

/** The layer order the layer starts on: no layer listed, so the pane keeps the order the chart gave it. */
const EMPTY_LAYER_ORDER: PricePaneLayerOrder = { topFirst: [], aboveBars: 0 };

/**
 * The display layer for indicator frames: one series per plot, plus the levels and fills the frame
 * describes. Levels are price lines and fills are a primitive, both hung on the first line plot
 * series, so they share its pane, its price scale and its hide/show. An indicator shown in a pane of
 * its own draws every plot there, keeps that pane across reloads, and gives it back when it is
 * removed.
 */
export class IndicatorLayer {
  private readonly shown = new Map<string, Shown>();
  /** The indicator the chart has selected; its plots paint the selection handles. */
  private selectedId: string | null = null;
  /** The height every price-pane indicator paints at, by instance id. */
  private zOrders: IndicatorZOrders = EMPTY_Z_ORDERS;
  /** The pane's layers topmost first, and how many of them paint over the price bars. */
  private layerOrder: PricePaneLayerOrder = EMPTY_LAYER_ORDER;
  /** The listeners told when the heights change, which is when the pane's layers are rebuilt. */
  private readonly paintOrderListeners = new Set<() => void>();
  /** What the chart does for the own panes; null until the chart connects it. */
  private ownPaneHooks: OwnPaneHooks | null = null;
  /** The heights and the order the saved indicators give the own panes the layer holds. */
  private readonly ownPaneLayout: OwnPaneLayout;

  constructor(
    private readonly chart: IChartApi,
    /** The series that draws the price bars, whose price format the pane's axis keeps while a plot paints under it. */
    private readonly priceBars: ISeriesApi<'Candlestick'>,
  ) {
    this.ownPaneLayout = new OwnPaneLayout(chart, this);
  }

  /**
   * Draws a whole frame for `id`; a frame without plots keeps neither. A frame whose look is the one
   * already shown only rewrites its bars, so its series, level lines, fills and pane scale stay as they
   * are. `pane` picks the price pane or a pane of its own, which opens on auto scale, fitting its own data.
   */
  show(
    id: string,
    frame: IndicatorFrame,
    pane: ChartIndicatorPane = 'overlay',
    options: IndicatorShowOptions = DEFAULT_SHOW_OPTIONS,
  ): void {
    const lookKey = frameLookKey(frame, pane, options.priceLabelsVisible);
    const shown = this.shown.get(id);
    if (shown !== undefined && shown.lookKey === lookKey) {
      this.writeBars(shown, frame);
      return;
    }
    const heldPane = shown?.ownPane ?? null;
    const heldScale = heldPane === null ? null : readOwnPaneScale(heldPane);
    this.clear(id);
    this.draw(id, frame, this.paneToDrawIn(heldPane, pane, options.paneHeight), options, lookKey);
    const drawnPane = this.shown.get(id)?.ownPane ?? null;
    if (drawnPane !== null) {
      restoreOwnPaneScale(drawnPane, drawnPane === heldPane && heldScale !== null ? heldScale : OPENING_OWN_PANE_SCALE);
    }
    if (drawnPane !== heldPane) {
      // A pane that came or went takes the saved order again, so a pane opened again is not left at the bottom.
      this.ownPaneLayout.restoreOrder();
      this.ownPaneHooks?.panesChanged();
    }
  }

  /**
   * Applies a live frame to `id`. A frame for an unknown id, or with another plot count than the
   * one shown, does nothing: the producer shows the whole frame again. Levels and fills are read on
   * `show` only, so a live frame carries them unchanged.
   */
  update(id: string, frame: IndicatorFrame): void {
    const shown = this.shown.get(id);
    if (shown === undefined || shown.series.length !== frame.plots.length) {
      return;
    }
    for (const bar of frame.bars) {
      const seconds = timeOf(bar);
      if (shown.lastTimeSeconds !== null && seconds < shown.lastTimeSeconds) {
        // The library refuses an update older than its last point; a rewritten history arrives as `show`.
        continue;
      }
      for (const [plotIndex, series] of shown.series.entries()) {
        const point = pointOf(bar, frame.plots[plotIndex], plotIndex);
        if (point !== null) {
          series.update(point);
        }
      }
      shown.lastTimeSeconds = seconds;
    }
  }

  /** Hides or shows every plot, level and fill of `id`; an unknown id does nothing. */
  setHidden(id: string, hidden: boolean): void {
    const shown = this.shown.get(id);
    if (shown === undefined) {
      return;
    }
    shown.hidden = hidden;
    for (const [plotIndex, series] of shown.series.entries()) {
      setPlotSeriesHidden(series, hidden, shown.plotVisible[plotIndex]);
    }
    setLevelLinesHidden(shown.levelLines, shown.levels, hidden);
    fitScaleToLevels(hostSeriesOf(shown.series), shown.levels, shown.hidden);
    shown.fillPrimitive?.setHidden(hidden);
  }

  /** Draws the selection handles on the plots of `id`, and off those of the indicator selected before it. */
  setSelected(id: string | null): void {
    if (this.selectedId === id) {
      return;
    }
    this.showHandles(this.selectedId, false);
    this.selectedId = id;
    this.showHandles(id, true);
  }

  /**
   * Takes the height every price-pane indicator paints at and tells the listeners, which rebuild the pane's layers.
   * The heights alone say nothing about where an indicator stands among the drawings, so they only store the input.
   */
  setPaintOrder(zOrders: IndicatorZOrders): void {
    this.zOrders = zOrders;
    for (const listener of this.paintOrderListeners) {
      listener();
    }
  }

  /** The heights it holds for the price-pane indicators, by instance id. */
  indicatorZOrders(): IndicatorZOrders {
    return this.zOrders;
  }

  /**
   * Orders the pane's series by `order` and keeps it, so a frame drawn later takes the place its indicator holds in it.
   */
  applyLayerOrder(order: PricePaneLayerOrder): void {
    this.layerOrder = order;
    this.applyStoredLayerOrder();
  }

  /** Calls `listener` whenever the heights change; the returned function stops the calls. */
  subscribePaintOrder(listener: () => void): () => void {
    this.paintOrderListeners.add(listener);
    return () => {
      this.paintOrderListeners.delete(listener);
    };
  }

  /** Stores what the chart does for the own panes, so the layer can tell it when one comes or goes. */
  connectOwnPanes(hooks: OwnPaneHooks): void {
    this.ownPaneHooks = hooks;
  }

  /** Gives the own panes the saved heights and the saved order, then tells the chart its panes changed. */
  setPaneLayout(placements: readonly OwnPanePlacement[]): void {
    this.ownPaneLayout.set(placements);
    this.ownPaneHooks?.panesChanged();
  }

  /** Each indicator that draws in a pane of its own, with the pane and the plots that paint there. */
  ownPanes(): IndicatorOwnPane[] {
    return [...this.shown].flatMap(([instanceId, { ownPane, series, precision }]) =>
      ownPane === null ? [] : [{ instanceId, pane: ownPane.pane, series, precision }],
    );
  }

  /** Removes everything `id` drew and gives back the pane it held, if any. */
  remove(id: string): void {
    const heldPane = this.shown.get(id)?.ownPane ?? null;
    this.clear(id);
    if (this.selectedId === id) {
      this.selectedId = null;
    }
    removeOwnPane(this.chart, heldPane);
    if (heldPane !== null) {
      this.ownPaneHooks?.panesChanged();
    }
  }

  destroy(): void {
    for (const id of [...this.shown.keys()]) {
      this.remove(id);
    }
  }

  /** Every indicator it draws, in the order it was shown, as plain copies for the dev hook. */
  state(): IndicatorLayerState[] {
    return [...this.shown.entries()].map(([id, shown]) => ({
      id,
      hidden: shown.hidden,
      plots: shown.series.map((series, plotIndex) => plotStateOf(series, shown.titles[plotIndex])),
      levels: shown.levels.map(levelStateOf),
      fills: shown.fills.map(fillStateOf),
      paneIndex: drawnPaneOf(shown.series) ?? PRICE_PANE_INDEX,
      paneHeight: this.paneHeightOf(shown),
      precision: shown.precision,
      selectionHandles: this.selectedId === id,
      seriesOrder: shown.series[0]?.seriesOrder() ?? null,
    }));
  }

  /** The height of every own pane it holds, relative to the price pane, for the app to save. */
  paneHeights(): IndicatorPaneHeight[] {
    const heights: IndicatorPaneHeight[] = [];
    for (const [instanceId, shown] of this.shown) {
      const paneHeight = this.paneHeightOf(shown);
      if (paneHeight !== null) {
        heights.push({ instanceId, paneHeight });
      }
    }
    return heights;
  }

  /** The decimals `id` writes its values with; null for an unknown id or a frame that states none. */
  precisionOf(id: string): number | null {
    return this.shown.get(id)?.precision ?? null;
  }

  /** The element an own-pane indicator's legend row sits in; null for an overlay or an unknown id. */
  paneLegendHost(id: string): HTMLElement | null {
    return this.shown.get(id)?.ownPane?.overlay.element ?? null;
  }

  /** Each plot's value at the bar with `logicalIndex`, for the legend; an unknown id has none. */
  valuesAt(id: string, logicalIndex: number): IndicatorLegendValue[] {
    const shown = this.shown.get(id);
    if (shown === undefined) {
      return [];
    }
    return shown.series.map((series) => legendValueOf(series, logicalIndex));
  }

  /** The indicator whose plot the pane point lands on, topmost first; null when it lands on none. */
  indicatorAt(point: PanePoint): string | null {
    return pickIndicatorAt(this.chart, this.shown, point);
  }

  /**
   * Whether a price-pane indicator painting over `zOrder` has a plot under the price pane point: only the indicators
   * the heights place higher than it count, since a plot at or under that height paints beneath it.
   */
  paintsOverAt(x: number, y: number, zOrder: number): boolean {
    const higher = [...this.shown].filter(([id]) => (this.zOrders.get(id) ?? Number.NEGATIVE_INFINITY) > zOrder);
    return pickIndicatorAt(this.chart, higher, { paneIndex: PRICE_PANE_INDEX, x, y }) !== null;
  }

  /** Whether the own pane of `instanceId` has a plot under the pane point; false for an overlay or an unknown id. */
  hasPlotAt(instanceId: string, x: number, y: number): boolean {
    const shown = this.shown.get(instanceId);
    if (shown === undefined || shown.ownPane === null) {
      return false;
    }
    const paneIndex = shown.ownPane.pane.paneIndex();
    return pickIndicatorAt(this.chart, [[instanceId, shown]], { paneIndex, x, y }) !== null;
  }

  /** Draws `frame` for `id`, in its own pane or on the price pane when `ownPane` is null. */
  private draw(
    id: string,
    frame: IndicatorFrame,
    ownPane: OwnPane | null,
    options: IndicatorShowOptions,
    lookKey: string,
  ): void {
    // The pane's index is read here rather than when it was added: indices shift when another pane goes.
    const paneIndex = paneIndexOf(ownPane);
    const precision = frame.precision ?? null;
    const series = frame.plots.map((plot, plotIndex) => {
      const plotSeries = addPlotSeries(this.chart, plot, paneIndex, precision, options.priceLabelsVisible);
      plotSeries.setData(pointsOf(frame.bars, plot, plotIndex));
      return plotSeries;
    });
    if (ownPane !== null) {
      applyPlotScaleMargins(this.chart, ownPane.pane, frame.plots[0]);
    }
    const levels = frame.levels ?? [];
    const fills = frame.fills ?? [];
    const hostSeries = hostSeriesOf(series);
    const drawn: Shown = {
      series,
      titles: frame.plots.map((plot) => plot.title),
      plotVisible: frame.plots.map((plot) => plot.visible !== false),
      lastTimeSeconds: lastTimeOf(frame.bars),
      hidden: false,
      levels,
      levelLines: hostSeries === undefined ? [] : createLevelLines(hostSeries, levels),
      fills,
      fillPrimitive: hostSeries === undefined ? null : this.attachFill(hostSeries, series, levels, fills),
      axisPrimitive: hostSeries === undefined || ownPane === null ? null : this.attachAxis(hostSeries, id),
      ownPane,
      precision,
      lookKey,
    };
    this.shown.set(id, drawn);
    fitScaleToLevels(hostSeriesOf(drawn.series), drawn.levels, drawn.hidden);
    // A frame drawn again appends fresh series, so the whole listed order goes back over the pane.
    this.applyStoredLayerOrder();
    if (id === this.selectedId) {
      this.showHandles(id, true);
    }
  }

  /**
   * Puts the layers around the price bars: the ones under the bars drop to the pane's foot, each over the one listed
   * after it, and then the ones over the bars rise to its top in the same way. Both passes work bottom row first, so
   * each step leaves the series placed before it where it belongs.
   */
  private applyStoredLayerOrder(): void {
    const { topFirst, aboveBars } = this.layerOrder;
    for (const layer of topFirst.slice(aboveBars)) {
      this.placeLayer(layer, BOTTOM_PAINT_ORDER, this.priceBars.options().priceFormat);
    }
    for (const layer of topFirst.slice(0, aboveBars).reverse()) {
      this.placeLayer(layer, TOP_PAINT_ORDER);
    }
  }

  /** The series a layer places: the plots of an indicator, or the one series the layer names. */
  private seriesOf(layer: PricePaneLayer): readonly ISeriesApi<SeriesType>[] {
    if (layer.kind === 'series') {
      return [layer.series];
    }
    return this.shown.get(layer.instanceId)?.series ?? [];
  }

  /**
   * Places every series of `layer` at `order`, at the pane's foot or at its top, and a series told a price format takes
   * it first. The library writes the pane's price axis with the format of the series the pane lists first, so a series
   * that goes under the candles carries their format and the axis keeps labelling prices for the candles.
   */
  private placeLayer(layer: PricePaneLayer, order: number, priceFormat?: PriceFormat): void {
    for (const series of this.seriesOf(layer)) {
      if (priceFormat !== undefined) {
        series.applyOptions({ priceFormat });
      }
      series.setSeriesOrder(order);
    }
  }

  /** Rewrites the bars of a shown indicator whose look is unchanged, leaving everything it draws alone. */
  private writeBars(shown: Shown, frame: IndicatorFrame): void {
    for (const [plotIndex, series] of shown.series.entries()) {
      series.setData(pointsOf(frame.bars, frame.plots[plotIndex], plotIndex));
    }
    shown.lastTimeSeconds = lastTimeOf(frame.bars);
  }

  /** Removes every series, level line and fill of `id`; the pane it holds stays with the layer. */
  private clear(id: string): void {
    const shown = this.shown.get(id);
    if (shown === undefined) {
      return;
    }
    // `chart.removeSeries` fires `crosshairMove` synchronously, so `shown` must drop `id` before its series go.
    this.shown.delete(id);
    this.detachExtras(shown);
    for (const series of shown.series) {
      removePlotSeries(this.chart, series);
    }
  }

  /**
   * The pane `id` draws in next: the pane of its own it already holds or a new one, and none for an
   * overlay, which gives a held pane back to the chart. A new pane takes the height the indicator was
   * saved with; a pane already held keeps the one the user gave it.
   */
  private paneToDrawIn(
    heldPane: OwnPane | null,
    pane: ChartIndicatorPane,
    paneHeight: number | undefined,
  ): OwnPane | null {
    if (pane === 'own') {
      return heldPane ?? addOwnPane(this.chart, paneHeight);
    }
    removeOwnPane(this.chart, heldPane);
    return null;
  }

  /** An own pane's height relative to the price pane; null for an overlay. */
  private paneHeightOf(shown: Shown): number | null {
    if (shown.ownPane === null) {
      return null;
    }
    return shown.ownPane.pane.getStretchFactor() / pricePaneStretchFactor(this.chart);
  }

  /** Shows or hides the selection handles of the plots of `id`; an unknown or absent id shows nothing. */
  private showHandles(id: string | null, selected: boolean): void {
    const shown = id === null ? undefined : this.shown.get(id);
    for (const series of shown?.series ?? []) {
      setPlotSeriesHandles(series, selected);
    }
  }

  /** Attaches on the host series the primitive that paints the tools' labels on that pane's price axis. */
  private attachAxis(hostSeries: IndicatorPlotSeries, instanceId: string): ISeriesPrimitive<Time> | null {
    const primitive = this.ownPaneHooks?.axisPrimitive(instanceId) ?? null;
    if (primitive === null) {
      return null;
    }
    hostSeries.attachPrimitive(primitive);
    return primitive;
  }

  /** Attaches the fill primitive to the host series, which owns the pane the band is drawn in. */
  private attachFill(
    hostSeries: IndicatorPlotSeries,
    series: readonly IndicatorPlotSeries[],
    levels: readonly IndicatorLevel[],
    fills: readonly IndicatorFill[],
  ): IndicatorFillPrimitive | null {
    if (fills.length === 0) {
      return null;
    }
    const primitive = new IndicatorFillPrimitive(series, levels, fills);
    hostSeries.attachPrimitive(primitive);
    return primitive;
  }

  /** Takes the fill and axis primitives and the level lines off the host series before the series themselves go. */
  private detachExtras(shown: Shown): void {
    const hostSeries = hostSeriesOf(shown.series);
    if (hostSeries === undefined) {
      return;
    }
    if (shown.fillPrimitive !== null) {
      hostSeries.detachPrimitive(shown.fillPrimitive);
    }
    if (shown.axisPrimitive !== null) {
      hostSeries.detachPrimitive(shown.axisPrimitive);
    }
    removeLevelLines(hostSeries, shown.levelLines);
  }
}
