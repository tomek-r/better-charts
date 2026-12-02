import { test, expect } from '@playwright/test';
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive } from 'lightweight-charts';
import { PricePaneStacking } from '../src/features/chart/engine/surface/pricePaneStacking';
import type { PricePaneLayerOrder } from '../src/features/chart/engine/indicators/indicatorLayer';
import type { DrawingRef, DrawingZOrder } from '../src/features/chart/engine/drawings/drawingStack';
import type { ChartDrawingPaintTarget } from '../src/features/chart/engine/tools/toolContract';
import type { RenderViewport } from '../src/features/chart/engine/surface/overlayRenderer';

/**
 * How the price pane's drawings are split into runs and placed among the pane's series: one empty host
 * series per run, each host carrying a primitive that paints its run. The stacking talks to the chart
 * library through a handful of accessors, so these cases drive it without a browser or a chart.
 */

/** The tool every drawing of these cases belongs to; the stacking only passes the id through. */
const TOOL_ID = 'tool';

/** The bitmap the fake render target reports, which the drawings' paint target reads for its pixels. */
const BITMAP_SIZE = { width: 600, height: 400 };

/** A viewport the drawings' paint never reads, because the fake `paintDrawings` only records its calls. */
const NO_VIEWPORT = {} as RenderViewport;

/** One host series as these cases drive it: its place in the pane and the primitive it paints from. */
class FakeHostSeries {
  order = 0;
  readonly primitives: ISeriesPrimitive[] = [];

  attachPrimitive(primitive: ISeriesPrimitive): void {
    this.primitives.push(primitive);
  }

  seriesOrder(): number {
    return this.order;
  }
}

/** The indicator layer the stacking reads the heights from and hands the pane's order to. */
interface FakeLayer {
  readonly zOrders: Map<string, number>;
  readonly orders: PricePaneLayerOrder[];
  listener: () => void;
  indicatorZOrders(): ReadonlyMap<string, number>;
  subscribePaintOrder(listener: () => void): () => void;
  applyLayerOrder(order: PricePaneLayerOrder): void;
}

interface StackingHarness {
  readonly stacking: PricePaneStacking;
  readonly layer: FakeLayer;
  /** The host series the stacking added, in the order it added them. */
  readonly hosts: FakeHostSeries[];
  /** The host series the stacking removed, in the order it removed them. */
  readonly removed: FakeHostSeries[];
  /** Every call the host primitives made to paint a run. */
  readonly paints: Array<{ readonly target: ChartDrawingPaintTarget; readonly refs: readonly DrawingRef[] }>;
  /** The drawings the stacking reads on each refresh; a case assigns a new list to move them. */
  drawings: DrawingZOrder[];
}

/** The series API the stacking expects; the fake carries only the members the stacking touches. */
function asHostSeries(host: FakeHostSeries): ISeriesApi<'Line'> {
  return host as unknown as ISeriesApi<'Line'>;
}

function fakeLayer(): FakeLayer {
  const layer: FakeLayer = {
    zOrders: new Map(),
    orders: [],
    listener: () => undefined,
    indicatorZOrders: () => layer.zOrders,
    subscribePaintOrder: (listener) => {
      layer.listener = listener;
      return () => {
        layer.listener = () => undefined;
      };
    },
    applyLayerOrder: (order) => {
      layer.orders.push(order);
    },
  };
  return layer;
}

/** One drawing at one height of the price pane's merged order. */
function drawingAt(drawingId: string, zOrder: number): DrawingZOrder {
  return { ref: { toolId: TOOL_ID, drawingId }, zOrder };
}

/** A stacking over fakes, with the host series and the paint calls it makes readable. */
function buildStacking(): StackingHarness {
  const layer = fakeLayer();
  const hosts: FakeHostSeries[] = [];
  const removed: FakeHostSeries[] = [];
  const paints: StackingHarness['paints'] = [];
  const harness: StackingHarness = {
    layer,
    hosts,
    removed,
    paints,
    drawings: [],
    stacking: new PricePaneStacking({
      layer,
      drawingZOrders: () => harness.drawings,
      paintDrawings: (target, refs) => {
        paints.push({ target, refs });
      },
      viewport: () => NO_VIEWPORT,
      addHostSeries: () => {
        const host = new FakeHostSeries();
        hosts.push(host);
        return asHostSeries(host);
      },
      removeHostSeries: (series) => {
        const host = hosts.find((candidate) => asHostSeries(candidate) === series);
        if (host !== undefined) {
          removed.push(host);
        }
      },
    }),
  };
  return harness;
}

/** A render target that paints in media coordinates and reports one-to-one pixels on its bitmap. */
function fakeRenderTarget() {
  const media = { context: {} as CanvasRenderingContext2D };
  const bitmap = {
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
    bitmapSize: BITMAP_SIZE,
  };
  return {
    useMediaCoordinateSpace: (paint: (scope: typeof media) => void) => paint(media),
    useBitmapCoordinateSpace: <T>(read: (scope: typeof bitmap) => T) => read(bitmap),
  } as never;
}

/** The renderer of the first pane view of a host series' primitive, which paints that host's run. */
function runRenderer(host: FakeHostSeries | undefined): IPrimitivePaneRenderer | null {
  const views: readonly IPrimitivePaneView[] = host?.primitives[0]?.paneViews?.() ?? [];
  return views[0]?.renderer() ?? null;
}

/** A stacking refreshed once over two drawings with the indicator 'ema' between them. */
function refreshedAroundEma() {
  const harness = buildStacking();
  harness.drawings = [drawingAt('low', 300), drawingAt('high', 900)];
  harness.layer.zOrders.set('ema', 600);
  harness.stacking.refresh();
  return harness;
}

test('an indicator between two drawings gets a host on each side of it', () => {
  const harness = refreshedAroundEma();

  expect(harness.hosts).toHaveLength(2);
  expect(harness.layer.orders).toEqual([
    {
      topFirst: [
        { kind: 'series', series: asHostSeries(harness.hosts[0]) },
        { kind: 'indicator', instanceId: 'ema' },
        { kind: 'series', series: asHostSeries(harness.hosts[1]) },
      ],
      aboveBars: 3,
    },
  ]);
});

test('two drawings that stand next to each other paint from one host, bottom first', () => {
  const harness = buildStacking();
  harness.drawings = [drawingAt('low', 300), drawingAt('high', 400)];

  harness.stacking.refresh();
  const renderer = runRenderer(harness.hosts[0]);
  renderer?.draw(fakeRenderTarget());

  expect(harness.hosts).toHaveLength(1);
  expect(harness.paints.map(({ refs }) => refs.map((ref) => ref.drawingId))).toEqual([['low', 'high']]);
});

test('a drawing under an indicator paints from a series under it, below the bars', () => {
  const harness = buildStacking();
  harness.drawings = [drawingAt('low', -5)];
  harness.layer.zOrders.set('ema', -2);

  harness.stacking.refresh();

  expect(harness.layer.orders).toEqual([
    {
      topFirst: [
        { kind: 'indicator', instanceId: 'ema' },
        { kind: 'series', series: asHostSeries(harness.hosts[0]) },
      ],
      aboveBars: 0,
    },
  ]);
});

test('a refresh that changes nothing does not hand the pane another order', () => {
  const harness = buildStacking();
  harness.drawings = [drawingAt('low', 300)];

  harness.stacking.refresh();
  harness.stacking.refresh();

  expect(harness.layer.orders).toHaveLength(1);
});

test('a run that disappears takes its host series with it', () => {
  const harness = refreshedAroundEma();

  harness.drawings = [drawingAt('high', 900)];
  harness.stacking.refresh();

  expect(harness.removed).toEqual([harness.hosts[1]]);
  expect(harness.stacking.drawingHostOrders().map(({ drawingIds }) => drawingIds)).toEqual([['high']]);
});

test('new heights rebuild the order the pane lays out', () => {
  const harness = buildStacking();
  harness.drawings = [drawingAt('high', 900)];
  harness.stacking.refresh();

  harness.layer.zOrders.set('ema', 1200);
  harness.layer.listener();

  expect(harness.layer.orders).toHaveLength(2);
  expect(harness.layer.orders[1]?.topFirst[0]).toEqual({ kind: 'indicator', instanceId: 'ema' });
});
