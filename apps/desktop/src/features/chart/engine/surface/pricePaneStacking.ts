import {
  LineSeries,
  type IChartApi,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type ISeriesApi,
  type LineSeriesPartialOptions,
} from 'lightweight-charts';
import { PRICE_PANE } from '../drawings/drawingPaneStore';
import type { DrawingRef, DrawingZOrder } from '../drawings/drawingStack';
import type { IndicatorLayer, PricePaneLayer } from '../indicators/indicatorLayer';
import { PRICE_PANE_INDEX } from '../indicators/indicatorPanes';
import type { ChartDrawingPaintTarget } from '../tools/toolContract';
import type { ChartToolSet } from '../tools/toolSet';
import { createDrawingPaintTarget } from './drawTarget';
import { ChartSeriesPrimitive } from './chartSeriesPrimitive';
import type { RenderViewport } from './overlayRenderer';
import { mergePricePane, type PricePaneItem } from './pricePaneOrder';

/**
 * Options of the empty line series the drawings are painted from: it carries no value, no price
 * line and no crosshair marker, and it never widens the price scale, so it only supplies a place
 * in the pane's series order.
 */
const DRAWING_HOST_OPTIONS: LineSeriesPartialOptions = {
  lastValueVisible: false,
  priceLineVisible: false,
  crosshairMarkerVisible: false,
  autoscaleInfoProvider: () => null,
};

/** The height of the price bars in the merged order, which every stored height is read against. */
const BARS_Z_ORDER = 0;

/** Separates the parts of the order key, which tells an unchanged layout from a changed one. */
const KEY_SEPARATOR = '|';

/** The render target a series primitive's renderer draws on. */
type DrawingRenderTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

/** The part of the indicator layer the stacking reads and writes. */
export interface PricePaneStackingDeps {
  readonly layer: Pick<IndicatorLayer, 'indicatorZOrders' | 'subscribePaintOrder' | 'applyLayerOrder'>;
  readonly drawingZOrders: () => readonly DrawingZOrder[];
  readonly paintDrawings: (target: ChartDrawingPaintTarget, refs: readonly DrawingRef[]) => void;
  readonly viewport: () => RenderViewport;
  readonly addHostSeries: () => ISeriesApi<'Line'>;
  readonly removeHostSeries: (series: ISeriesApi<'Line'>) => void;
}

/** Where the pane places one host series, and the drawings that series paints, bottom first. */
export interface DrawingHostOrder {
  readonly drawingIds: readonly string[];
  readonly seriesOrder: number;
}

/** Consecutive drawings of the merged price pane order, bottom first. */
interface DrawingRunLayer {
  readonly kind: 'drawings';
  readonly refs: readonly DrawingRef[];
}

/** One indicator of the merged price pane order, which paints its plots as a layer of its own. */
interface IndicatorRunLayer {
  readonly kind: 'indicator';
  readonly instanceId: string;
}

type StackLayer = DrawingRunLayer | IndicatorRunLayer;

interface PaintLayout {
  readonly layers: readonly StackLayer[];
  /** How many of the leading layers stand over the price bars, so their series paint over the candles. */
  readonly aboveBars: number;
}

interface DrawingHost {
  readonly series: ISeriesApi<'Line'>;
  readonly primitive: DrawingRunPrimitive;
}

/**
 * Paints one run of drawings from a series primitive attached to that run's host series.
 *
 * The pane view asks for the 'normal' z-order, so the run is drawn right after the host series
 * itself, in the host's place among the pane's series, instead of over every series the way a
 * 'top' view is. The run keeps its refs bottom first so that within the run the taller drawing paints
 * last and stays on top.
 */
class DrawingRunPrimitive extends ChartSeriesPrimitive {
  private readonly deps: PricePaneStackingDeps;
  private readonly renderer: IPrimitivePaneRenderer;
  private readonly views: readonly IPrimitivePaneView[];
  private refs: readonly DrawingRef[] = [];

  constructor(deps: PricePaneStackingDeps) {
    super();
    this.deps = deps;
    this.renderer = { draw: (target) => this.paint(target) };
    this.views = [{ zOrder: () => 'normal', renderer: () => this.renderer }];
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  setRefs(refs: readonly DrawingRef[]): void {
    this.refs = refs;
  }

  drawingIds(): readonly string[] {
    return this.refs.map((ref) => ref.drawingId);
  }

  repaint(): void {
    this.requestUpdate?.();
  }

  private paint(target: DrawingRenderTarget): void {
    target.useMediaCoordinateSpace(({ context }) => {
      const paintTarget = createDrawingPaintTarget(target, context, this.deps.viewport());
      this.deps.paintDrawings(paintTarget, this.refs);
    });
  }
}

/**
 * Paints the price pane's drawings between its series by height.
 *
 * The drawings, the indicators and the price bars are merged into one order and every run of
 * drawings that stands next to another in that order paints from its own empty line series. A
 * run paints as one layer because nothing can be interleaved between two drawings that are
 * adjacent in the merged order, so one series per run gives exactly the drawing order the user
 * sees while keeping the number of host series small.
 *
 * Each run paints from a host series instead of from a pane primitive because the library draws
 * a series primitive right after its own series: the host's place among the pane's series is
 * therefore the drawing's height in the pane, and an indicator can paint over the drawings under
 * it and under the drawings above it.
 *
 * The hosts paint nothing themselves: they carry no data, are kept out of the price scale and
 * out of the crosshair, and exist only to hold a place in the series order.
 */
export class PricePaneStacking {
  private readonly deps: PricePaneStackingDeps;
  private readonly hosts: DrawingHost[] = [];
  private readonly unsubscribePaintOrder: () => void;
  private appliedOrderKey: string | undefined;

  constructor(deps: PricePaneStackingDeps) {
    this.deps = deps;
    this.unsubscribePaintOrder = deps.layer.subscribePaintOrder(() => this.refresh());
  }

  /** Rebuilds the runs, the host series and the pane's layer order from the current heights. */
  refresh(): void {
    const layout = collectStackLayers(mergePricePane(this.pricePaneRows()));
    const topFirst: PricePaneLayer[] = [];
    let runCount = 0;
    for (const layer of layout.layers) {
      if (layer.kind === 'indicator') {
        topFirst.push({ kind: 'indicator', instanceId: layer.instanceId });
        continue;
      }
      const host = this.hostForRun(runCount);
      runCount += 1;
      host.primitive.setRefs(layer.refs);
      topFirst.push({ kind: 'series', series: host.series });
    }
    const hostsChanged = this.trimHosts(runCount);
    const orderKey = layoutKey(layout);
    if (hostsChanged || orderKey !== this.appliedOrderKey) {
      this.appliedOrderKey = orderKey;
      this.deps.layer.applyLayerOrder({ topFirst, aboveBars: layout.aboveBars });
    }
    this.repaintHosts();
  }

  /** The drawings each host series paints, bottom first, and the place the pane gives that series. */
  drawingHostOrders(): DrawingHostOrder[] {
    return this.hosts.map((host) => ({
      drawingIds: host.primitive.drawingIds(),
      seriesOrder: host.series.seriesOrder(),
    }));
  }

  destroy(): void {
    this.unsubscribePaintOrder();
    const hosts = this.hosts.splice(0);
    this.appliedOrderKey = undefined;
    // `removeHostSeries` fires `crosshairMove` synchronously, so the tracking state above must be empty first.
    for (const host of hosts) {
      this.deps.removeHostSeries(host.series);
    }
  }

  private pricePaneRows(): readonly PricePaneItem[] {
    const indicatorRows = Array.from(this.deps.layer.indicatorZOrders(), ([instanceId, zOrder]) =>
      indicatorRow(instanceId, zOrder),
    );
    return [
      ...this.deps.drawingZOrders().map(({ ref, zOrder }) => drawingRow(ref, zOrder)),
      ...indicatorRows,
      { ref: { kind: 'bars' }, zOrder: BARS_Z_ORDER },
    ];
  }

  private hostForRun(runIndex: number): DrawingHost {
    const existing = this.hosts[runIndex];
    if (existing !== undefined) {
      return existing;
    }
    const host = this.createHost();
    this.hosts.push(host);
    return host;
  }

  private createHost(): DrawingHost {
    const series = this.deps.addHostSeries();
    const primitive = new DrawingRunPrimitive(this.deps);
    series.attachPrimitive(primitive);
    return { series, primitive };
  }

  /** Drops the hosts of the runs that no longer exist and reports whether any host went away. */
  private trimHosts(runCount: number): boolean {
    let removed = false;
    while (this.hosts.length > runCount) {
      const host = this.hosts.pop();
      if (host !== undefined) {
        this.deps.removeHostSeries(host.series);
        removed = true;
      }
    }
    return removed;
  }

  private repaintHosts(): void {
    for (const host of this.hosts) {
      host.primitive.repaint();
    }
  }
}

function drawingRow(ref: DrawingRef, zOrder: number): PricePaneItem {
  return { ref: { kind: 'drawing', toolId: ref.toolId, drawingId: ref.drawingId }, zOrder };
}

function indicatorRow(instanceId: string, zOrder: number): PricePaneItem {
  return { ref: { kind: 'indicator', instanceId }, zOrder };
}

/** Splits the merged order, highest first, into the layers the pane paints from. */
function collectStackLayers(merged: readonly PricePaneItem[]): PaintLayout {
  const layers: StackLayer[] = [];
  let aboveBars = 0;
  let run: DrawingRef[] | undefined;

  const endRun = (): void => {
    if (run === undefined) {
      return;
    }
    layers.push({ kind: 'drawings', refs: [...run].reverse() });
    run = undefined;
  };

  for (const row of merged) {
    if (row.ref.kind === 'drawing') {
      if (run === undefined) {
        run = [];
      }
      run.push({ toolId: row.ref.toolId, drawingId: row.ref.drawingId });
      continue;
    }
    endRun();
    if (row.ref.kind === 'indicator') {
      layers.push({ kind: 'indicator', instanceId: row.ref.instanceId });
      continue;
    }
    aboveBars = layers.length;
  }
  endRun();
  return { layers, aboveBars };
}

function layoutKey(layout: PaintLayout): string {
  return [String(layout.aboveBars), ...layout.layers.map(stackLayerKey)].join(KEY_SEPARATOR);
}

function stackLayerKey(layer: StackLayer): string {
  if (layer.kind === 'indicator') {
    return `indicator:${layer.instanceId}`;
  }
  return `drawings:${layer.refs.map(drawingKey).join(KEY_SEPARATOR)}`;
}

function drawingKey(ref: DrawingRef): string {
  return `${ref.toolId}${KEY_SEPARATOR}${ref.drawingId}`;
}

/** The drawing operations the stacking reads from the chart's tool set. */
export type StackedDrawings = Pick<ChartToolSet, 'drawingZOrdersOn' | 'paintDrawingRefs'>;

/**
 * Builds the price pane's stacking on `chart`: its hosts are line series of the price pane, and it paints the
 * drawings of `drawings` in the order the heights give. It is refreshed once, so the hosts exist before the first paint.
 */
export function createPricePaneStacking(
  chart: IChartApi,
  layer: PricePaneStackingDeps['layer'],
  drawings: StackedDrawings,
  viewport: () => RenderViewport,
): PricePaneStacking {
  const stacking = new PricePaneStacking({
    layer,
    drawingZOrders: () => drawings.drawingZOrdersOn(PRICE_PANE),
    paintDrawings: (target, refs) => drawings.paintDrawingRefs(target, refs),
    viewport,
    addHostSeries: () => chart.addSeries(LineSeries, DRAWING_HOST_OPTIONS, PRICE_PANE_INDEX),
    removeHostSeries: (series) => chart.removeSeries(series),
  });
  stacking.refresh();
  return stacking;
}
