import { expect, test } from '@playwright/test';
import { PriceScaleMode, type ISeriesApi, type SeriesType } from 'lightweight-charts';
import {
  ChartZoom,
  type ChartZoomFrame,
  MIN_FRAME_SLOTS,
  type ZoomedView,
  type ZoomViewport,
} from '../src/features/chart/engine/viewport/chartZoom';

const NEWEST_BAR_TIME = 1_700_000_000;

/** The frame most of these tests zoom to first. */
const STANDARD_ZOOM_FRAME: ChartZoomFrame = {
  paneId: null,
  fromSlot: 4,
  toSlot: 14,
  fromPrice: 100,
  toPrice: 120,
};

/** A pane's time scale as a zoom step sees it: hands out a fresh view per zoom and records what it is told. */
class FakeViewport implements ZoomViewport {
  readonly slotsShown: { left: number; right: number }[] = [];
  readonly viewsTaken: ZoomedView[] = [];
  readonly viewsRestored: ZoomedView[] = [];

  zoomedView(): ZoomedView {
    const taken = this.viewsTaken.length;
    const view: ZoomedView = {
      barSpacing: 4 + taken,
      newestBarTime: NEWEST_BAR_TIME + taken,
      slotsPastNewest: 10 + taken,
      following: true,
    };
    this.viewsTaken.push(view);
    return view;
  }

  showSlots(left: number, right: number): void {
    this.slotsShown.push({ left, right });
  }

  showZoomedView(view: ZoomedView): void {
    this.viewsRestored.push(view);
  }
}

/** A pane's price scale as the zoom holds it: a range set by hand, or auto scale following the bars. */
class FakePriceScale {
  autoScale: boolean;
  visibleRange: { from: number; to: number } | null = null;

  constructor(autoScale: boolean) {
    this.autoScale = autoScale;
  }

  options(): { autoScale: boolean; mode: PriceScaleMode } {
    return { autoScale: this.autoScale, mode: PriceScaleMode.Normal };
  }

  applyOptions(options: { autoScale?: boolean }): void {
    if (options.autoScale !== undefined) {
      this.autoScale = options.autoScale;
    }
  }

  /** A range held by hand, which leaves auto scale off as the real scale does. */
  setVisibleRange(range: { from: number; to: number }): void {
    this.visibleRange = range;
    this.autoScale = false;
  }

  getVisibleRange(): { from: number; to: number } | null {
    return this.visibleRange;
  }
}

/** A pane's series, only as far as a zoom uses it: its own price scale. */
class FakeSeries {
  readonly scale: FakePriceScale;

  constructor(autoScale: boolean) {
    this.scale = new FakePriceScale(autoScale);
  }

  priceScale(): FakePriceScale {
    return this.scale;
  }

  asSeries(): ISeriesApi<SeriesType> {
    return this as unknown as ISeriesApi<SeriesType>;
  }
}

/** The pieces one test drives: the fake pane, the zoom over it and the price scale writes it reported. */
interface ZoomHarness {
  readonly viewport: FakeViewport;
  readonly zoom: ChartZoom;
  readonly scaleWrites: () => number;
}

/** A zoom harness that also hands out the auto-scaled pane's series it was zoomed over. */
interface ZoomedPaneHarness extends ZoomHarness {
  readonly series: FakeSeries;
}

/** A zoom over a fake pane, remembering the count of price scale writes it reports. */
function zoomOver(seriesOnPane: (paneId: string | null) => FakeSeries | undefined): ZoomHarness {
  const viewport = new FakeViewport();
  let writes = 0;
  const reportScaleWrite = (): void => {
    writes += 1;
  };
  const zoom = new ChartZoom(viewport, (paneId) => seriesOnPane(paneId)?.asSeries(), reportScaleWrite);
  return { viewport, zoom, scaleWrites: () => writes };
}

/** A zoom over a fresh auto-scaled pane, already zoomed once to the given frame. */
function zoomOverAutoScaledPane(frame: ChartZoomFrame): ZoomedPaneHarness {
  const series = new FakeSeries(true);
  const harness = zoomOver(() => series);
  harness.zoom.zoomTo(frame);
  return { ...harness, series };
}

/** Proves the pane's price scale stayed as it was, with no write reported to it. */
function assertPriceScaleLeftAlone(series: FakeSeries, scaleWrites: () => number): void {
  expect(series.scale.autoScale).toBe(true);
  expect(series.scale.visibleRange).toBe(null);
  expect(scaleWrites()).toBe(0);
}

test('a frame dragged from right to left zooms to the same slots and prices', () => {
  const series = new FakeSeries(true);
  const { viewport, zoom } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 14, toSlot: 4, fromPrice: 120, toPrice: 100 });

  expect(viewport.slotsShown).toStrictEqual([{ left: 4, right: 14 }]);
  expect(series.scale.visibleRange).toStrictEqual({ from: 100, to: 120 });
  expect(series.scale.autoScale).toBe(false);
});

test('a frame narrower than two slots is widened around its middle', () => {
  const series = new FakeSeries(true);
  const { viewport, zoom } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 10.25, toSlot: 10.75, fromPrice: 100, toPrice: 120 });

  expect(viewport.slotsShown).toStrictEqual([{ left: 9.5, right: 11.5 }]);
});

test('a frame exactly two slots wide keeps its edges', () => {
  const series = new FakeSeries(true);
  const { viewport, zoom } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 10, toSlot: 10 + MIN_FRAME_SLOTS, fromPrice: 100, toPrice: 120 });

  expect(viewport.slotsShown).toStrictEqual([{ left: 10, right: 12 }]);
});

test('two zooms step back through both views, most recent first', () => {
  const { viewport, zoom } = zoomOverAutoScaledPane(STANDARD_ZOOM_FRAME);

  zoom.zoomTo({ paneId: null, fromSlot: 6, toSlot: 10, fromPrice: 105, toPrice: 115 });
  expect(zoom.canZoomOut()).toBe(true);

  zoom.zoomOut();
  expect(viewport.viewsRestored).toStrictEqual([viewport.viewsTaken[1]]);

  zoom.zoomOut();
  expect(viewport.viewsRestored).toStrictEqual([viewport.viewsTaken[1], viewport.viewsTaken[0]]);
  expect(zoom.canZoomOut()).toBe(false);
});

test('a zoom taken over an auto-scaled pane puts auto scale back on', () => {
  const series = new FakeSeries(true);
  const { zoom } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });
  expect(series.scale.autoScale).toBe(false);

  zoom.zoomOut();
  expect(series.scale.autoScale).toBe(true);
});

test('a zoom taken over a held price range puts that range back', () => {
  const series = new FakeSeries(false);
  series.scale.setVisibleRange({ from: 90, to: 110 });
  const { zoom } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });
  expect(series.scale.visibleRange).toStrictEqual({ from: 100, to: 120 });

  zoom.zoomOut();
  expect(series.scale.visibleRange).toStrictEqual({ from: 90, to: 110 });
  expect(series.scale.autoScale).toBe(false);
});

test('a frame with no price height leaves the price scale alone both ways', () => {
  const series = new FakeSeries(true);
  const { zoom, scaleWrites } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 100 });
  assertPriceScaleLeftAlone(series, scaleWrites);

  zoom.zoomOut();
  assertPriceScaleLeftAlone(series, scaleWrites);
});

test('a frame with a non-finite price leaves the price scale alone', () => {
  const series = new FakeSeries(true);
  const { zoom, scaleWrites } = zoomOver(() => series);

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: Number.NaN, toPrice: 120 });

  assertPriceScaleLeftAlone(series, scaleWrites);
});

test('a pane that is gone gets only its time back', () => {
  const series = new FakeSeries(false);
  series.scale.setVisibleRange({ from: 90, to: 110 });
  let paneExists = true;
  const { viewport, zoom, scaleWrites } = zoomOver(() => (paneExists ? series : undefined));

  zoom.zoomTo({ paneId: 'rsi-pane', fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });
  paneExists = false;
  zoom.zoomOut();

  expect(viewport.viewsRestored).toStrictEqual([viewport.viewsTaken[0]]);
  expect(series.scale.visibleRange).toStrictEqual({ from: 100, to: 120 });
  expect(scaleWrites()).toBe(1);
});

test('clear forgets the steps so nothing is put back', () => {
  const { series, viewport, zoom } = zoomOverAutoScaledPane(STANDARD_ZOOM_FRAME);

  zoom.clear();
  expect(zoom.canZoomOut()).toBe(false);

  zoom.zoomOut();
  expect(viewport.viewsRestored).toStrictEqual([]);
  expect(series.scale.autoScale).toBe(false);
});

test('a pane with no view to remember is not zoomed', () => {
  const series = new FakeSeries(true);
  const viewport: ZoomViewport = {
    zoomedView: () => null,
    showSlots: () => {
      throw new Error('a pane with no view must not show slots');
    },
    showZoomedView: () => {
      throw new Error('nothing was remembered');
    },
  };
  const seriesOfPane = (): ISeriesApi<SeriesType> => series.asSeries();
  const noScaleWrite = (): void => {
    throw new Error('a zoom with no view leaves the price scale alone');
  };
  const zoom = new ChartZoom(viewport, seriesOfPane, noScaleWrite);

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });

  expect(zoom.canZoomOut()).toBe(false);
  expect(series.scale.autoScale).toBe(true);
});

test('a listener hears only the moments the zoom stack crosses empty', () => {
  const series = new FakeSeries(true);
  const { zoom } = zoomOver(() => series);
  const heard: boolean[] = [];
  const stopListening = zoom.subscribe(() => {
    heard.push(zoom.canZoomOut());
  });

  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });
  zoom.zoomTo({ paneId: null, fromSlot: 6, toSlot: 10, fromPrice: 105, toPrice: 115 });
  expect(heard).toStrictEqual([true]);

  zoom.zoomOut();
  expect(heard).toStrictEqual([true]);

  zoom.zoomOut();
  expect(heard).toStrictEqual([true, false]);

  zoom.clear();
  expect(heard).toStrictEqual([true, false]);

  stopListening();
  zoom.zoomTo({ paneId: null, fromSlot: 4, toSlot: 14, fromPrice: 100, toPrice: 120 });
  expect(heard).toStrictEqual([true, false]);
});
