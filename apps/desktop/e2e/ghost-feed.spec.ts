import { expect, test } from '@playwright/test';
import type {
  ChartDrawingPaintTarget,
  ChartDrawTarget,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import {
  DEFAULT_AVERAGE_HIGH_LOW,
  DEFAULT_VARIANCE_PERCENT,
  DEFAULT_VARIATION,
  GHOST_FEED_MAX_ANCHORS,
  ghostAverageHighLowOf,
  ghostCandleOf,
  type GhostNoise,
  ghostNoiseOf,
  ghostPointSizeOf,
  ghostSegmentSlots,
  ghostSegmentsOf,
  type GhostShape,
  ghostVariationOf,
} from '../src/features/tools/forecast/ghostFeedGeometry';
import {
  ghostFeedHandles,
  ghostFeedPlugin,
  ghostPlacementStep,
  nearGhostFeed,
  paintGhostFeed,
} from '../src/features/tools/forecast/ghostFeedPlugin';
import { timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../src/features/tools/geometry/anchorPoint';
import { PointDrawingTool, type GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { createBarToolSession, paneSeriesOf } from './helpers/barToolSession';
import type { BodyDragStartSeam, PlacementStartSeam } from './helpers/drawingToolSeams';
import { createPreviewToolHost, expectEachPluginBuildsItsTool } from './helpers/fakeToolHost';
import {
  PANE_HEIGHT_PX,
  SLOT_WIDTH_PX,
  recordingCanvas,
  type PaneBar,
  type PanePriceAxis,
  type PaneSeries,
  type RecordedPaint,
} from './helpers/positionPane';

/**
 * The ghost feed tool: the slots its presses round to, the middle line between its points, the candles
 * each slot draws from its four numbers, the Average high-low a placement takes from the loaded bars,
 * and the preview the drawing is committed as. Pure Node, no browser: every check drives the tool, its
 * paint or its pure geometry.
 */

/** The pane's price mapping: prices span the pane's height, so a price sits that many pixels above its bottom. */
const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** The first bar's instant and the bar length of the checks' series. */
const FIRST_BAR_SECONDS = 1_700_000_000;
const BAR_SECONDS = 60;

/** The prices of one bar of the checks' series. */
interface BarPrices {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/**
 * The bars of the checks' series: six bars whose ranges are 2, 3, 4, 5, 6 and 4 price units, so their
 * mean high-low is 4 price units, standing on the slots 0 to 5 from the first bar on.
 */
const MEAN_BAR_RANGE = 4;
const CHECK_BARS: readonly BarPrices[] = [
  { open: 9, high: 11, low: 9, close: 10 },
  { open: 9, high: 12, low: 9, close: 10 },
  { open: 9, high: 13, low: 9, close: 11 },
  { open: 9.5, high: 14.5, low: 9.5, close: 12 },
  { open: 10, high: 16, low: 10, close: 13 },
  { open: 13, high: 17, low: 13, close: 15 },
];

/** One bar's prices, repeated along the long series of the checks. */
const ONE_BAR: BarPrices = { open: 10, high: 11, low: 9, close: 10.5 };

/** Six bars that each stand at one price, whose mean high-low is no range at all. */
const FLAT_BARS: readonly BarPrices[] = [
  { open: 10, high: 10, low: 10, close: 10 },
  { open: 10, high: 10, low: 10, close: 10 },
  { open: 10, high: 10, low: 10, close: 10 },
  { open: 10, high: 10, low: 10, close: 10 },
  { open: 10, high: 10, low: 10, close: 10 },
  { open: 10, high: 10, low: 10, close: 10 },
];

/** The candle shape and variation the checks that paint or hit candles read, so their numbers are explicit. */
const CANDLE_AVERAGE_POINTS = 500;
const CANDLE_VARIANCE_PERCENT = 50;
const CANDLE_VARIATION = 5;
const CANDLE_SHAPE: GhostShape = {
  averageHighLow: CANDLE_AVERAGE_POINTS,
  variancePercent: CANDLE_VARIANCE_PERCENT,
};

/** The settings that give a feed the candle shape and variation above, and no other. */
const CANDLE_SETTINGS = {
  averageHighLow: CANDLE_AVERAGE_POINTS,
  variance: CANDLE_VARIANCE_PERCENT,
  variation: CANDLE_VARIATION,
};

/** How far in price a body drag of the checks moves a feed, with no slot asked for. */
const DRAG_PRICE_SHIFT = 4;

const TEST_DRAWING_ID = 'ghost-feed-1';

/** The session the checks drive the ghost feed with: the host it sits on, its defaults and its contexts. */
const GHOST_FEED_SESSION = createBarToolSession(ghostFeedPlugin, PANE_PRICE_AXIS, TEST_DRAWING_ID);

/** How many slots of one segment the spread checks read, and the mean distance independent draws give. */
const SPREAD_SLOTS = 1000;
const MIN_INDEPENDENT_MEAN_DISTANCE = 0.3;
const MAX_INDEPENDENT_MEAN_DISTANCE = 0.37;

/** The share of one segment's slots a rising candle takes when its close and open are independent draws. */
const MIN_RISING_SHARE = 0.4;
const MAX_RISING_SHARE = 0.6;

/** The two variations whose candles the spread checks hold apart. */
const FIRST_VARIATION = 1;
const SECOND_VARIATION = 2;

/** The price a pane of the checks' second session cannot place, and the price its scale stops at. */
const SCALE_TOP_PRICE = 100;
const OFF_SCALE_PRICE = 300;

/** A pane whose scale stops at the price above it, so a higher price has no y it can be painted at. */
const OFF_SCALE_AXIS: PanePriceAxis = {
  priceToY: (price) => (price > SCALE_TOP_PRICE ? Number.NaN : PANE_HEIGHT_PX - price),
  yToPrice: (y) => PANE_HEIGHT_PX - y,
};

/** The session whose pane cannot place a price above its scale. */
const OFF_SCALE_SESSION = createBarToolSession(ghostFeedPlugin, OFF_SCALE_AXIS, TEST_DRAWING_ID);

/** The slots and prices of a feed whose middle point lies off that pane's scale, so its line breaks there. */
const BROKEN_LINE_SLOTS: readonly number[] = [0, 1, 2, 3, 4];
const BROKEN_LINE_PRICES: readonly number[] = [0, 40, OFF_SCALE_PRICE, 90, 94];
/** A price on the line the off-scale point would have joined, and one on a line that stays. */
const GAP_PRICE = 65;
const LINE_PRICE = 20;

/** The settings of a feed whose candles stay a point wide, painted invisible, so a press only meets its line. */
const LINE_ONLY_SETTINGS = { averageHighLow: 1, variance: 1, 'candles.visible': false };

/** A point in pane CSS px. */
interface PaneCoordinates {
  readonly x: number;
  readonly y: number;
}

/** The instant the bar at a slot of the checks' series prints at, in whole milliseconds. */
function barTimeMs(slot: number): number {
  return (FIRST_BAR_SECONDS + slot * BAR_SECONDS) * MS_PER_SECOND;
}

/** Where a price sits on the checks' pane. */
function paneY(price: number): number {
  return PANE_PRICE_AXIS.priceToY(price);
}

/** The pane point of a slot of the checks' series at a price. */
function pointAt(slot: number, price: number): PaneCoordinates {
  return { x: SLOT_WIDTH_PX * slot, y: paneY(price) };
}

/** One bar of the checks' series at a slot. */
function barAt(slot: number, prices: BarPrices): PaneBar {
  return { time: FIRST_BAR_SECONDS + slot * BAR_SECONDS, volume: 1, ...prices };
}

/** A series of the given bars, a bar length apart from the first bar's instant. */
function seriesOf(prices: readonly BarPrices[]): PaneSeries {
  return paneSeriesOf(
    prices.map((barPrices, slot) => barAt(slot, barPrices)),
    BAR_SECONDS,
  );
}

/** One anchor of a feed on a slot of the checks' series, at a price. */
function anchorAtSlot(slot: number, price: number): TimePriceAnchor {
  return { timeMs: barTimeMs(slot), price };
}

/** The anchors of a feed on the given slots, each at the price the checks give for it. */
function anchorsAt(slots: readonly number[], prices: readonly number[]): GeometricAnchor[] {
  return slots.map((slot, index) => anchorAtSlot(slot, prices[index] ?? 0));
}

/** The digits the checks' pane writes its prices with, which set how far one point reaches. */
function paneDigitsOf(host: ChartToolHost): number {
  return Number(host.barSeries.pricePrecision) || 0;
}

/** The int input the ghost feed declares under this id, failing loudly while it declares another kind. */
function intInputOf(id: string) {
  const input = ghostFeedPlugin.inputs?.find((candidate) => candidate.id === id);
  if (input?.kind !== 'int') {
    throw new Error(`The ghost feed declares its ${id} input as an int.`);
  }
  return input;
}

/**
 * The ghost feed's tool on a host: the plugin builds the point drawing tool below its shared chart
 * tool class, which is the one the checks press, drag and paint.
 */
function feedToolOn(host: ChartToolHost): PointDrawingTool {
  return new ghostFeedPlugin.toolClass(host) as unknown as PointDrawingTool;
}

/** Presses on a pane point and releases it, which is one press of a placement. */
function pressAt(tool: PointDrawingTool, point: PaneCoordinates): void {
  (tool as unknown as PlacementStartSeam).beginPlacement(point.x, point.y);
  tool.pointerUp('released');
}

/** Places a feed on the given slots, ending it with a press on the slot its last point rounds to. */
function placeFeed(tool: PointDrawingTool, slots: readonly number[]): void {
  slots.forEach((slot, index) => pressAt(tool, pointAt(slot, 10 + index)));
  const lastSlot = slots[slots.length - 1];
  if (lastSlot !== undefined) {
    pressAt(tool, pointAt(lastSlot, 10 + slots.length - 1));
  }
}

/** Drags the tool's one drawing's body from one pane point to another, holding the pointer on the way. */
function dragFeed(tool: PointDrawingTool, from: PaneCoordinates, to: PaneCoordinates): void {
  const started = (tool as unknown as BodyDragStartSeam).startDrag(onlyEntryOf(tool), null, from.x, from.y);
  expect(started).toBe(true);
  expect(tool.pointerMove(to.x, to.y)).toBe(true);
}

/** The tool's one placed drawing, failing loudly while the tool holds another number of them. */
function onlyEntryOf(tool: PointDrawingTool) {
  const entries = tool.drawings.entries();
  const [entry] = entries;
  if (entry === undefined || entries.length !== 1) {
    throw new Error('The tool holds one placed drawing.');
  }
  return entry;
}

/** Paints one drawing's context onto a recording canvas. */
function paintedOf(context: GeometricDrawingContext): RecordedPaint {
  const paint = recordingCanvas();
  paintGhostFeed({ context: paint.context } as unknown as ChartDrawingPaintTarget, context);
  return paint;
}

/** The paint of the tool's one placed drawing, read from the anchors and settings the tool stores. */
function paintOfTool(tool: PointDrawingTool, host: ChartToolHost): RecordedPaint {
  const entry = onlyEntryOf(tool);
  return paintedOf(GHOST_FEED_SESSION.contextOf(host, entry.drawing.anchors(), entry.settings));
}

/** A pane draw target that paints onto a recording canvas, so the placement preview can be read back. */
function paneDrawTarget(recorded: ReturnType<typeof recordingCanvas>): ChartDrawTarget {
  return {
    layer: { depth: 'belowTradingOverlays', surface: 'pane' },
    context: recorded.context,
  } as unknown as ChartDrawTarget;
}

/**
 * What a recording canvas painted, its canvas left out: two recordings never share the canvas functions
 * they painted through, so only the paths, shapes, texts and boxes they hold can be compared.
 */
function paintedContentOf(paint: RecordedPaint) {
  return { paths: paint.paths, shapes: paint.shapes, texts: paint.texts, boxes: paint.boxes };
}

/** The ys of the candle bodies a paint filled, in the order it painted them. */
function bodyYsOf(paint: RecordedPaint): number[][] {
  return paint.shapes.map((shape) => shape.points.map((point) => point.y));
}

/** The height of a painted candle body, in pixels: the checks' pane makes one pixel one price unit. */
function bodyHeightOf(shape: RecordedPaint['shapes'][number]): number {
  const ys = shape.points.map((point) => point.y);
  return Math.max(...ys) - Math.min(...ys);
}

/** The slot a painted candle stands on, read from the middle of the body it painted. */
function paintedSlotOf(shape: RecordedPaint['shapes'][number]): number {
  const xs = shape.points.map((point) => point.x);
  return Math.round((Math.min(...xs) + Math.max(...xs)) / 2 / SLOT_WIDTH_PX);
}

/** The xs of one recorded path's points, in the order it drew them. */
function pathXsOf(path: RecordedPaint['paths'][number]): number[] {
  return path.points.map((point) => point.x);
}

/** Every y a paint drew, bodies and strokes alike, in the order it drew them. */
function allYsOf(paint: RecordedPaint): number[] {
  return [
    ...paint.shapes.flatMap((shape) => shape.points.map((point) => point.y)),
    ...paint.paths.flatMap((path) => path.points.map((point) => point.y)),
  ];
}

/** Asserts every number of a list sits within a thousandth of a pixel of the one the checks expect. */
function expectYsClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => {
    expect(actual[index] ?? Number.NaN).toBeCloseTo(value, 3);
  });
}

/** The draws of the first `SPREAD_SLOTS` slots of one segment, in slot order, for the spread checks. */
function slotNoiseOf(variation: number): GhostNoise[] {
  return Array.from({ length: SPREAD_SLOTS }, (_, slotOffset) => ghostNoiseOf(variation, 0, slotOffset));
}

/** The four draws of a candle, read one column across a segment's slots. */
interface DrawColumns {
  readonly offset: readonly number[];
  readonly size: readonly number[];
  readonly open: readonly number[];
  readonly close: readonly number[];
}

/** One column per place of a slot's draws, each in slot order. */
function drawColumnsOf(noise: readonly GhostNoise[]): DrawColumns {
  return {
    offset: noise.map(([offset]) => offset),
    size: noise.map(([, size]) => size),
    open: noise.map(([, , open]) => open),
    close: noise.map(([, , , close]) => close),
  };
}

/** Asserts two columns of draws stand as far apart as independent numbers do: a third of their span. */
function expectIndependent(left: readonly number[], right: readonly number[]): void {
  expect(left).toHaveLength(right.length);
  const distance = left.reduce((total, value, index) => total + Math.abs(value - (right[index] ?? 0)), 0);
  const mean = distance / left.length;
  expect(mean).toBeGreaterThanOrEqual(MIN_INDEPENDENT_MEAN_DISTANCE);
  expect(mean).toBeLessThanOrEqual(MAX_INDEPENDENT_MEAN_DISTANCE);
}

test('the ghost feed plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool([ghostFeedPlugin], () => createPreviewToolHost());
});

test('the ghost feed declares its inputs, its hidden coordinates and its default style', () => {
  const settings = GHOST_FEED_SESSION.defaultSettings();
  expect(settings['averageHighLow']).toBe(DEFAULT_AVERAGE_HIGH_LOW);
  expect(settings['variance']).toBe(DEFAULT_VARIANCE_PERCENT);
  expect(settings['variation']).toBe(DEFAULT_VARIATION);
  expect(settings['candles.visible']).toBe(true);
  expect(settings['candles.opacity']).toBe(50);
  expect(settings['candleUp.color']).toBe('#ace5dc');
  expect(settings['candleDown.color']).toBe('#faa1a4');
  expect(settings['borders.visible']).toBe(true);
  expect(settings['borderUp.color']).toBe('#089981');
  expect(settings['borderDown.color']).toBe('#f23645');
  expect(settings['wick.visible']).toBe(true);
  expect(settings['wick.color']).toBe('#808080');
  expect(readLineStyle(settings, 'lines')).toEqual({
    visible: true,
    color: '#808080',
    width: 1,
    style: 'solid',
  });

  const average = intInputOf('averageHighLow');
  expect(average.defaultValue).toBe(DEFAULT_AVERAGE_HIGH_LOW);
  expect(average.minValue).toBe(1);
  expect(average.maxValue).toBeUndefined();
  const variance = intInputOf('variance');
  expect(variance.defaultValue).toBe(DEFAULT_VARIANCE_PERCENT);
  expect(variance.minValue).toBe(1);
  expect(variance.maxValue).toBe(100);
  const variation = intInputOf('variation');
  expect(variation.defaultValue).toBe(DEFAULT_VARIATION);
  expect(variation.minValue).toBe(0);
  expect(variation.maxValue).toBeUndefined();

  expect(ghostFeedPlugin.points).toMatchObject({
    min: 2,
    max: 2000,
    anchor: 'timePrice',
    coordinates: 'hidden',
  });
});

test('two joined segments fill the slots between them and the last one fills its end slot', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const barSeries = host.barSeries;
  const joined = ghostSegmentsOf(anchorsAt([0, 2, 5], [10, 12, 14]), barSeries);
  expect(joined.map((segment) => segment.index)).toEqual([0, 1]);
  expect(joined.map((segment) => ghostSegmentSlots(segment, { from: 0, to: 8 }))).toEqual([
    [0, 1],
    [2, 3, 4, 5],
  ]);

  // A segment running left fills the same slots from its smaller rounded slot up to its larger one.
  const leftward = ghostSegmentsOf(anchorsAt([5, 1], [10, 12]), barSeries);
  expect(leftward.map((segment) => ghostSegmentSlots(segment, { from: 0, to: 8 }))).toEqual([[1, 2, 3, 4, 5]]);
  const thenLeft = ghostSegmentsOf(anchorsAt([5, 2, 0], [10, 12, 14]), barSeries);
  expect(thenLeft.map((segment) => ghostSegmentSlots(segment, { from: 0, to: 8 }))).toEqual([
    [2, 3, 4],
    [0, 1, 2],
  ]);

  // A press between two bars rounds to the nearer slot.
  const between = { timeMs: barTimeMs(1) + (barTimeMs(2) - barTimeMs(1)) * 0.6, price: 10 };
  const rounded = ghostSegmentsOf([anchorAtSlot(0, 10), between], barSeries);
  expect(rounded.map((segment) => ghostSegmentSlots(segment, { from: -5, to: 5 }))).toEqual([[0, 1, 2]]);

  // Only the slots a pane shows are filled, so a segment crossing the pane stays cheap.
  const [firstSegment] = thenLeft;
  if (firstSegment === undefined) {
    throw new Error('The checks place a feed of three points.');
  }
  expect(ghostSegmentSlots(firstSegment, { from: 3, to: 4 })).toEqual([3, 4]);
});

test('a candle reads its four prices from the middle line, the shape and four given numbers', () => {
  const shape = { averageHighLow: 20, variancePercent: 50 };
  // 20 * (1 - 2 * 0.25) * 0.5 = 5 points offset and 20 * (1 + (0.5 - 0.5) * 0.5) = 20 points size:
  // low = -5, high = 15, open = -5 + 15 = 10 and close = -5 + 5 = 0 points from the line's own price.
  const falling = ghostCandleOf(100, 0.01, shape, [0.25, 0.5, 0.75, 0.25]);
  expect(falling.low).toBeCloseTo(99.95, 6);
  expect(falling.high).toBeCloseTo(100.15, 6);
  expect(falling.open).toBeCloseTo(100.1, 6);
  expect(falling.close).toBeCloseTo(100, 6);
  expect(falling.rising).toBe(false);

  const rising = ghostCandleOf(100, 0.01, shape, [0.25, 0.5, 0.25, 0.75]);
  expect(rising.open).toBeCloseTo(100, 6);
  expect(rising.close).toBeCloseTo(100.1, 6);
  expect(rising.rising).toBe(true);

  // A candle whose close equals its open reads as an up candle.
  const flat = ghostCandleOf(100, 0.01, shape, [0.25, 0.5, 0.5, 0.5]);
  expect(flat.close).toBeCloseTo(flat.open, 6);
  expect(flat.rising).toBe(true);
});

test('the same variation, segment, slot offset and place always draw the same number', () => {
  expect(ghostNoiseOf(7, 2, 3)).toEqual(ghostNoiseOf(7, 2, 3));
  expect(ghostNoiseOf(7, 2, 3)).not.toEqual(ghostNoiseOf(8, 2, 3));
  expect(ghostNoiseOf(7, 2, 3)).not.toEqual(ghostNoiseOf(7, 3, 3));
  expect(ghostNoiseOf(7, 2, 3)).not.toEqual(ghostNoiseOf(7, 2, 4));

  const draws = ghostNoiseOf(11, 4, 9);
  expect(new Set(draws).size).toBe(4);
  draws.forEach((draw) => {
    expect(draw).toBeGreaterThanOrEqual(0);
    expect(draw).toBeLessThan(1);
  });
});

test('the draws of one segment stand as far apart as independent numbers, place by place and slot by slot', () => {
  const noise = slotNoiseOf(CANDLE_VARIATION);
  const { offset, size, open, close } = drawColumnsOf(noise);
  expectIndependent(open, close);
  expectIndependent(offset, size);
  expectIndependent(size, open);
  for (const column of [offset, size, open, close]) {
    expectIndependent(column.slice(0, -1), column.slice(1));
  }

  // A candle's size is never below zero, so its close draw alone decides whether the candle rises.
  const rising = noise.filter(([, , openDraw, closeDraw]) => closeDraw >= openDraw).length;
  expect(rising / noise.length).toBeGreaterThanOrEqual(MIN_RISING_SHARE);
  expect(rising / noise.length).toBeLessThanOrEqual(MAX_RISING_SHARE);
});

test('two Variations draw different candles of one segment, as far apart as independent numbers', () => {
  const first = drawColumnsOf(slotNoiseOf(FIRST_VARIATION));
  const second = drawColumnsOf(slotNoiseOf(SECOND_VARIATION));
  expect(first).not.toEqual(second);
  expectIndependent(first.offset, second.offset);
  expectIndependent(first.size, second.size);
  expectIndependent(first.open, second.open);
  expectIndependent(first.close, second.close);
});

test('a repaint, a move and a cancelled move keep the same candles', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const tool = feedToolOn(host);
  placeFeed(tool, [1, 3]);
  const before = paintOfTool(tool, host);
  expect(before.shapes.length).toBeGreaterThan(0);
  expect(paintedContentOf(paintOfTool(tool, host))).toEqual(paintedContentOf(before));

  // A move of no slot and a few prices raises every candle with its line and leaves none behind.
  dragFeed(tool, pointAt(2, 12), pointAt(2, 12 + DRAG_PRICE_SHIFT));
  tool.cancelGesture();
  expect(paintedContentOf(paintOfTool(tool, host))).toEqual(paintedContentOf(before));

  dragFeed(tool, pointAt(2, 12), pointAt(2, 12 + DRAG_PRICE_SHIFT));
  expect(tool.pointerUp('released')).toBe(true);
  const moved = paintOfTool(tool, host);
  expect(moved.shapes).toHaveLength(before.shapes.length);
  expectYsClose(
    allYsOf(moved),
    allYsOf(before).map((y) => y - DRAG_PRICE_SHIFT),
  );
});

test('another Variation draws other candles along the same line', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const anchors = anchorsAt([1, 3], [10, 12]);
  const defaults = GHOST_FEED_SESSION.defaultSettings();
  const first = paintedOf(GHOST_FEED_SESSION.contextOf(host, anchors, { ...defaults, variation: 0 }));
  const second = paintedOf(GHOST_FEED_SESSION.contextOf(host, anchors, { ...defaults, variation: 1 }));
  expect(first.shapes.length).toBeGreaterThan(0);
  expect(second.paths[0]).toEqual(first.paths[0]);
  expect(bodyYsOf(second)).not.toEqual(bodyYsOf(first));
});

test('a press on the last point’s own slot ends the feed, and is ignored while one point stands alone', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const tool = feedToolOn(host);

  pressAt(tool, pointAt(0, 10));
  expect(tool.hasGesture()).toBe(true);
  expect(tool.drawings.entries()).toHaveLength(0);

  pressAt(tool, pointAt(0, 12));
  expect(tool.hasGesture()).toBe(true);
  expect(tool.drawings.entries()).toHaveLength(0);

  pressAt(tool, pointAt(3, 14));
  expect(tool.hasGesture()).toBe(true);
  expect(tool.drawings.entries()).toHaveLength(0);

  pressAt(tool, pointAt(3, 16));
  expect(tool.hasGesture()).toBe(false);
  expect(onlyEntryOf(tool).drawing.anchors()).toEqual(anchorsAt([0, 3], [10, 14]));
});

test('the last point a feed may hold ends it', () => {
  const bars = Array.from({ length: GHOST_FEED_MAX_ANCHORS }, () => ONE_BAR);
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(bars));
  const placed = Array.from({ length: GHOST_FEED_MAX_ANCHORS - 1 }, (_, slot) => anchorAtSlot(slot, 10));

  const short = ghostPlacementStep(host, {
    anchor: anchorAtSlot(GHOST_FEED_MAX_ANCHORS - 2, 10),
    anchors: placed.slice(0, -1),
  });
  expect(short.kind).toBe('placing');

  const last = ghostPlacementStep(host, {
    anchor: anchorAtSlot(GHOST_FEED_MAX_ANCHORS - 1, 10),
    anchors: placed,
  });
  expect(last.kind).toBe('finished');
  if (last.kind === 'finished') {
    expect(last.anchors).toHaveLength(GHOST_FEED_MAX_ANCHORS);
  }
});

test('placing a feed takes its Average high-low from the loaded bars and its Variation from its first point', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const tool = feedToolOn(host);
  placeFeed(tool, [1, 3]);
  const entry = onlyEntryOf(tool);
  const digits = paneDigitsOf(host);
  expect(entry.settings['averageHighLow']).toBe(MEAN_BAR_RANGE * 10 ** digits);
  expect(entry.settings['averageHighLow']).toBe(ghostAverageHighLowOf(host.barSeries, digits));
  expect(entry.settings['averageHighLow']).not.toBe(DEFAULT_AVERAGE_HIGH_LOW);
  expect(ghostAverageHighLowOf(host.barSeries, 2)).toBe(MEAN_BAR_RANGE * 100);

  const first = timePriceOf(entry.drawing.anchors()[0]);
  if (first === undefined) {
    throw new Error('The placed feed holds a first point.');
  }
  expect(entry.settings['variation']).toBe(ghostVariationOf(first, host.barSeries, digits));

  // Bars that stand at one price leave no range at all, and the average stays at one point.
  const flatHost = GHOST_FEED_SESSION.hostOf(seriesOf(FLAT_BARS));
  expect(ghostAverageHighLowOf(flatHost.barSeries, 2)).toBe(1);
});

test('the preview of a feed paints the same candles as the drawing it finishes as', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const tool = feedToolOn(host);
  pressAt(tool, pointAt(1, 10));

  const preview = recordingCanvas();
  tool.pointerHover(pointAt(3, 14).x, pointAt(3, 14).y);
  tool.draw(paneDrawTarget(preview));
  expect(preview.shapes.length).toBeGreaterThan(0);

  pressAt(tool, pointAt(3, 14));
  pressAt(tool, pointAt(3, 14));
  const placed = paintOfTool(tool, host);
  expect(placed.shapes).toEqual(preview.shapes);
  expect(placed.paths).toEqual(preview.paths);
});

test('a press on a line or on a candle selects the feed, and one clear of both does not', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const anchors = anchorsAt([0, 2], [10, 14]);
  const settings = { ...GHOST_FEED_SESSION.defaultSettings(), ...CANDLE_SETTINGS };
  const context = GHOST_FEED_SESSION.contextOf(host, anchors, settings);

  // The middle line runs straight, so it passes the mean of its two points' prices on the slot between.
  expect(nearGhostFeed(SLOT_WIDTH_PX, paneY(12), context)).toBe(true);
  expect(nearGhostFeed(SLOT_WIDTH_PX * 100, paneY(12), context)).toBe(false);

  // The candle of the slot between the points stands on that line, so its body catches a press too.
  const candle = ghostCandleOf(
    12,
    ghostPointSizeOf(paneDigitsOf(host)),
    CANDLE_SHAPE,
    ghostNoiseOf(CANDLE_VARIATION, 0, 1),
  );
  expect(nearGhostFeed(SLOT_WIDTH_PX, paneY((candle.open + candle.close) / 2), context)).toBe(true);
});

test('a painted candle body is as high as the distance between its own open and close', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const anchors = anchorsAt([0, 2], [10, 14]);
  const settings = { ...GHOST_FEED_SESSION.defaultSettings(), ...CANDLE_SETTINGS };
  const paint = paintedOf(GHOST_FEED_SESSION.contextOf(host, anchors, settings));
  const [segment] = ghostSegmentsOf(anchors, host.barSeries);
  if (segment === undefined) {
    throw new Error('The checks place a feed of two points.');
  }
  expect(paint.shapes.length).toBeGreaterThan(0);

  for (const shape of paint.shapes) {
    const slotOffset = paintedSlotOf(shape) - segment.firstSlot;
    const noise = ghostNoiseOf(CANDLE_VARIATION, segment.index, slotOffset);
    // The middle price a candle stands on cancels out of the distance between its open and its close.
    const candle = ghostCandleOf(0, ghostPointSizeOf(paneDigitsOf(host)), CANDLE_SHAPE, noise);
    expect(bodyHeightOf(shape)).toBeCloseTo(Math.abs(candle.open - candle.close), 6);
  }
});

test('a point the pane cannot place breaks the line into runs painted and caught apart', () => {
  const host = OFF_SCALE_SESSION.hostOf(seriesOf(CHECK_BARS));
  const anchors = anchorsAt(BROKEN_LINE_SLOTS, BROKEN_LINE_PRICES);
  const settings = { ...OFF_SCALE_SESSION.defaultSettings(), ...LINE_ONLY_SETTINGS };
  const context = OFF_SCALE_SESSION.contextOf(host, anchors, settings);
  const paint = paintedOf(context);

  // The two runs stand either side of the off-scale point, and no path joins them across it.
  expect(paint.shapes).toHaveLength(0);
  expect(paint.paths.map(pathXsOf)).toEqual([
    [0, SLOT_WIDTH_PX],
    [SLOT_WIDTH_PX * 3, SLOT_WIDTH_PX * 4],
  ]);

  // A press on the stretch the off-scale point would have joined catches nothing, while one on a run does.
  expect(nearGhostFeed(SLOT_WIDTH_PX * 2, paneY(GAP_PRICE), context)).toBe(false);
  expect(nearGhostFeed(SLOT_WIDTH_PX / 2, paneY(LINE_PRICE), context)).toBe(true);
});

test('a selected feed offers one handle per point and each handle drags its own point', () => {
  const host = GHOST_FEED_SESSION.hostOf(seriesOf(CHECK_BARS));
  const anchors = anchorsAt([0, 2], [10, 14]);
  const handles = ghostFeedHandles(GHOST_FEED_SESSION.contextOf(host, anchors));
  expect(handles).toHaveLength(2);
  expect(handles[0]?.x).toBeCloseTo(0, 6);
  expect(handles[0]?.y).toBeCloseTo(paneY(10), 6);
  expect(handles[1]?.x).toBeCloseTo(SLOT_WIDTH_PX * 2, 6);
  expect(handles[1]?.y).toBeCloseTo(paneY(14), 6);

  const target = anchorAtSlot(1, 20);
  const dragged = handles[0]?.onDrag(anchors, target, host.barSeries) ?? [];
  expect(timePriceOf(dragged[0])).toEqual(target);
  expect(dragged[1]).toEqual(anchors[1]);
});
