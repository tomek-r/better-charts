import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import {
  barsPatternGeometryOf,
  DEFAULT_BARS_PATTERN_MODE,
  type BarsPatternFrame,
  type BarsPatternMode,
  type BarsPatternOptions,
} from '../src/features/tools/forecast/barsPatternGeometry';
import {
  barsPatternHandles,
  barsPatternPlugin,
  nearBarsPattern,
  paintBarsPattern,
} from '../src/features/tools/forecast/barsPatternPlugin';
import {
  fromDrawingPoint,
  timePriceOf,
  type GeometricAnchor,
  type TimePriceAnchor,
} from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import {
  PointDrawingTool,
  type GeometricDrawingContext,
  type GeometricHandle,
} from '../src/features/tools/geometry/pointDrawingTool';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { createBarToolSession, paneSeriesOf, placeDrawingOnSlots, type PlacedDrawing } from './helpers/barToolSession';
import { fakePane, newPaneCalls } from './helpers/fakePane';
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
 * The bars pattern tool: the source stretch its two presses pick, the prices its copy draws every bar at,
 * the two handles that place and stretch it, and the card of a source that is not loaded. Pure Node, no
 * browser: every check drives the tool, its paint or its pure geometry.
 */

/** The pane's price mapping: prices span 0 to the pane's height, so a price sits that many pixels above its bottom. */
const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** The first bar's instant and the bar length of the test's series. */
const FIRST_BAR_SECONDS = 1_700_000_000;
const BAR_SECONDS = 60;

/** The first slot of the gapped series that stands a weekend after the bar before it. */
const GAP_START_SLOT = 3;

/** How far apart the two bars either side of the gap stand: a weekend, in seconds. */
const WEEKEND_GAP_SECONDS = 2 * 24 * 60 * 60;

/** How far above the source's first price a placement puts the copy: 5 percent of the pane's height. */
const PLACEMENT_RAISE_SHARE = 0.05;

/** The copy's coordinates read back from stored prices are compared within a thousandth of a pixel. */
const COORDINATE_DIGITS = 3;

/** The colours and widths the drawing starts with, and the grey of its placement preview. */
const BARS_COLOR = withOpacityPercent('#2962ff', 90);
const BARS_WIDTH_PX = 2;
const PREVIEW_COLOR = '#808080';
const PREVIEW_WIDTH_PX = 1;

/** The message the drawing shows while its source bars are not loaded. */
const MISSING_SOURCE_MESSAGE = 'Bars pattern copies bars that are not loaded';

const TEST_DRAWING_ID = 'bars-pattern-1';

/** The session the checks drive the bars pattern with: the host it sits on, its defaults and its contexts. */
const BARS_PATTERN_SESSION = createBarToolSession(barsPatternPlugin, PANE_PRICE_AXIS, TEST_DRAWING_ID);

/** The prices of one source bar. */
interface BarPrices {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** The four source bars every hand-computed check reads, one per slot from the first bar on. */
const FOUR_BARS: readonly BarPrices[] = [
  { open: 10, high: 12, low: 9, close: 11 },
  { open: 11, high: 15, low: 10, close: 14 },
  { open: 14, high: 16, low: 13, close: 13.5 },
  { open: 13, high: 14, low: 12, close: 12.5 },
];

/** Four source bars whose first and last highs match, so the copy's last price equals its first. */
const EQUAL_END_BARS: readonly BarPrices[] = [
  { open: 10, high: 12, low: 9, close: 11 },
  { open: 11, high: 15, low: 10, close: 14 },
  { open: 14, high: 16, low: 13, close: 13.5 },
  { open: 12, high: 12, low: 11, close: 11.5 },
];

/** The tool's private drag entry point, driven directly with the placed drawing. */
interface BodyDragStartSeam {
  startDrag(entry: unknown, handle: null, x: number, y: number): boolean;
}

/** What a placement should hold: the copy's two anchors and the two source bars it copies. */
interface ExpectedPlacement {
  readonly copyStart: TimePriceAnchor;
  readonly copyEnd: TimePriceAnchor;
  readonly sourceFirstSlot: number;
  readonly sourceLastSlot: number;
}

/** One box a check expects a copied bar to paint: where it stands and the two prices it spans. */
interface ExpectedBox {
  readonly x: number;
  readonly high: number;
  readonly low: number;
}

/** The instant the bar at a slot of the test's series prints at, in whole milliseconds. */
function barTimeMs(slot: number): number {
  return (FIRST_BAR_SECONDS + slot * BAR_SECONDS) * MS_PER_SECOND;
}

/** Where a price sits on the test's pane. */
function paneY(price: number): number {
  return PANE_PRICE_AXIS.priceToY(price);
}

/** The pane's height in CSS px, which a placement raises the copy by a twentieth of. */
function paneHeightOf(host: ChartToolHost): number {
  return host.geometry.viewport().chartRect.height;
}

/** The copy price of a pattern whose source starts at `firstPrice`: that price raised by 5 percent of the pane. */
function raisedBy(firstPrice: number, host: ChartToolHost): number {
  return firstPrice + paneHeightOf(host) * PLACEMENT_RAISE_SHARE;
}

/** One bar of the test's series at a bar slot. */
function barAt(slot: number, prices: BarPrices): PaneBar {
  return { time: FIRST_BAR_SECONDS + slot * BAR_SECONDS, volume: 1, ...prices };
}

/** A chart series of the test's bars, a bar length apart from its first bar's instant. */
function seriesOf(prices: readonly BarPrices[]): PaneSeries {
  return paneSeriesOf(
    prices.map((barPrices, slot) => barAt(slot, barPrices)),
    BAR_SECONDS,
  );
}

/** A chart series whose bars from the gap on stand a weekend later than the slots they hold. */
function gappedSeriesOf(prices: readonly BarPrices[]): PaneSeries {
  const bars = prices.map((barPrices, slot) => {
    const bar = barAt(slot, barPrices);
    return slot < GAP_START_SLOT ? bar : { ...bar, time: bar.time + WEEKEND_GAP_SECONDS };
  });
  return paneSeriesOf(bars, BAR_SECONDS);
}

/** The instant the bar at a slot of a series prints at, in whole milliseconds. */
function seriesBarTimeMs(series: PaneSeries, slot: number): number {
  const bar = series.bars[slot];
  if (bar === undefined) {
    throw new Error('The series of the test holds no bar at that slot.');
  }
  return bar.time * MS_PER_SECOND;
}

/** The four anchors of one pattern: its copy from P1 to P2, and the source bars it copies from S1 to S2. */
function patternAnchorsOf(
  copyStart: TimePriceAnchor,
  copyEnd: TimePriceAnchor,
  sourceFirstSlot: number,
  sourceLastSlot: number,
): GeometricAnchor[] {
  // The source anchors' prices never shape the copy: it reads the bars themselves, so any price round-trips.
  return [
    copyStart,
    copyEnd,
    { timeMs: barTimeMs(sourceFirstSlot), price: 0 },
    { timeMs: barTimeMs(sourceLastSlot), price: 0 },
  ];
}

/** The anchors of a copy standing from the first bar to the fourth at 50 and 57, over the four-bar source. */
function fourBarAnchors(): GeometricAnchor[] {
  return patternAnchorsOf({ timeMs: barTimeMs(0), price: 50 }, { timeMs: barTimeMs(3), price: 57 }, 0, 3);
}

/** Paints a bars pattern context into a recording canvas. */
function paintedOf(context: GeometricDrawingContext): RecordedPaint {
  const paint = recordingCanvas();
  paintBarsPattern({ context: paint.context } as unknown as ChartDrawingPaintTarget, context);
  return paint;
}

/** The two handles a pattern offers, failing loudly while it offers fewer than two to drag. */
function handlesOf(
  host: ChartToolHost,
  anchors: readonly GeometricAnchor[],
  settings: SettingValues = BARS_PATTERN_SESSION.defaultSettings(),
): { readonly startHandle: GeometricHandle; readonly endHandle: GeometricHandle } {
  const [startHandle, endHandle] = barsPatternHandles(BARS_PATTERN_SESSION.contextOf(host, anchors, settings));
  if (startHandle === undefined || endHandle === undefined) {
    throw new Error('The selected pattern offers two handles to drag.');
  }
  return { startHandle, endHandle };
}

/** A bars pattern placed by two presses on bar slots, failing loudly while the presses placed none. */
function placePattern(series: PaneSeries, firstSlot: number, secondSlot: number): PlacedDrawing {
  const host = BARS_PATTERN_SESSION.hostOf(series);
  return placeDrawingOnSlots(new barsPatternPlugin.toolClass(host), host, [firstSlot, secondSlot]);
}

/** The anchors a placed pattern's stored points name, failing loudly while a point names none. */
function anchorsFromRecord(placed: PlacedDrawing): GeometricAnchor[] {
  return placed.points.map((point) => {
    const anchor = fromDrawingPoint(point, 'timePrice');
    if (anchor === undefined) {
      throw new Error('A stored point of the record names no time-price anchor.');
    }
    return anchor;
  });
}

/** Asserts anchors against the times and prices the checks computed. */
function expectTimePrices(anchors: readonly GeometricAnchor[], expected: readonly TimePriceAnchor[]): void {
  expect(anchors).toHaveLength(expected.length);
  expected.forEach(({ timeMs, price }, index) => {
    const anchor = timePriceOf(anchors[index]);
    expect(anchor?.timeMs).toBe(timeMs);
    expect(anchor?.price).toBeCloseTo(price, COORDINATE_DIGITS);
  });
}

/** Asserts the four anchors of a placed pattern: the copy's start and end, then its source's first and last bars. */
function expectPlacement(anchors: readonly GeometricAnchor[], expected: ExpectedPlacement): void {
  const [copyStart, copyEnd, sourceFirst, sourceLast] = anchors.map(timePriceOf);
  expect(copyStart?.timeMs).toBe(expected.copyStart.timeMs);
  expect(copyStart?.price).toBeCloseTo(expected.copyStart.price, COORDINATE_DIGITS);
  expect(copyEnd?.timeMs).toBe(expected.copyEnd.timeMs);
  expect(copyEnd?.price).toBeCloseTo(expected.copyEnd.price, COORDINATE_DIGITS);
  expect(sourceFirst?.timeMs).toBe(barTimeMs(expected.sourceFirstSlot));
  expect(sourceLast?.timeMs).toBe(barTimeMs(expected.sourceLastSlot));
}

/** The frame a pattern copies its loaded source in, failing loudly while it copies none. */
function frameOf(
  host: ChartToolHost,
  anchors: readonly GeometricAnchor[],
  options: BarsPatternOptions,
): BarsPatternFrame {
  const geometry = barsPatternGeometryOf(host.barSeries, anchors, options);
  if (geometry.kind !== 'copy') {
    throw new Error('The pattern of these checks copies its loaded source.');
  }
  return geometry.frame;
}

/** The four corners of one drawn bar box: as wide as the style's stroke, from its higher price to its lower. */
function boxCorners(x: number, higherPrice: number, lowerPrice: number): PanePoint[] {
  const half = BARS_WIDTH_PX / 2;
  return [
    { x: x - half, y: paneY(higherPrice) },
    { x: x + half, y: paneY(higherPrice) },
    { x: x + half, y: paneY(lowerPrice) },
    { x: x - half, y: paneY(lowerPrice) },
  ];
}

/** Asserts the painted boxes of a copy against hand-computed ones: one box per bar, in drawn order. */
function expectBoxes(paint: RecordedPaint, expected: readonly ExpectedBox[]): void {
  expect(paint.shapes).toHaveLength(expected.length);
  expected.forEach((box, index) => {
    const shape = paint.shapes[index];
    expect(shape?.color).toBe(BARS_COLOR);
    const corners = boxCorners(box.x, box.high, box.low);
    expect(shape?.points).toHaveLength(corners.length);
    corners.forEach((corner, cornerIndex) => {
      expect(shape?.points[cornerIndex]?.x).toBeCloseTo(corner.x, COORDINATE_DIGITS);
      expect(shape?.points[cornerIndex]?.y).toBeCloseTo(corner.y, COORDINATE_DIGITS);
    });
  });
}

/** Runs a check under a stand-in document whose canvas measures a fixed width per character, then takes it away. */
function withMeasuringDocument(check: () => void): void {
  const measuringContext = fakePane(newPaneCalls());
  const canvas = { getContext: () => measuringContext };
  const globals = globalThis as { document?: unknown };
  globals.document = { createElement: () => canvas };
  try {
    check();
  } finally {
    delete globals.document;
  }
}

test('the bars pattern plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool([barsPatternPlugin], () => createPreviewToolHost());
});

test('the bars pattern declares its inputs, its hidden coordinates and its default style', () => {
  const settings = BARS_PATTERN_SESSION.defaultSettings();
  expect(settings['mode']).toBe(DEFAULT_BARS_PATTERN_MODE);
  expect(settings['mirrored']).toBe(false);
  expect(settings['flipped']).toBe(false);
  expect(readLineStyle(settings, 'bars')).toEqual({
    visible: true,
    color: BARS_COLOR,
    width: BARS_WIDTH_PX,
    style: 'solid',
  });
  expect(barsPatternPlugin.points).toMatchObject({
    min: 4,
    max: 4,
    anchor: 'timePrice',
    coordinates: 'hidden',
  });
  const modeInput = barsPatternPlugin.inputs?.find((input) => input.id === 'mode');
  if (modeInput?.kind !== 'enum') {
    throw new Error('The bars pattern declares its Mode as an enum input.');
  }
  expect(modeInput.options.map((option) => option.title)).toEqual([
    'Bars',
    'Open-close',
    'Line close',
    'Line open',
    'Line high',
    'Line low',
    'Line HL2',
  ]);
});

test('the two presses mark the source stretch whatever their order', () => {
  const placed = placePattern(seriesOf(FOUR_BARS), 2, 0);
  expectPlacement(anchorsFromRecord(placed), {
    copyStart: { timeMs: barTimeMs(0), price: raisedBy(12, placed.host) },
    copyEnd: { timeMs: barTimeMs(2), price: raisedBy(12, placed.host) + 7 },
    sourceFirstSlot: 0,
    sourceLastSlot: 2,
  });
});

test('both presses on one bar take the next bar, and the previous one at the history’s end', () => {
  const nextPlaced = placePattern(seriesOf(FOUR_BARS), 1, 1);
  expectPlacement(anchorsFromRecord(nextPlaced), {
    copyStart: { timeMs: barTimeMs(1), price: raisedBy(15, nextPlaced.host) },
    copyEnd: { timeMs: barTimeMs(2), price: raisedBy(15, nextPlaced.host) + 6 },
    sourceFirstSlot: 1,
    sourceLastSlot: 2,
  });
  const previousPlaced = placePattern(seriesOf(FOUR_BARS), 3, 3);
  expectPlacement(anchorsFromRecord(previousPlaced), {
    copyStart: { timeMs: barTimeMs(2), price: raisedBy(16, previousPlaced.host) },
    copyEnd: { timeMs: barTimeMs(3), price: raisedBy(16, previousPlaced.host) + 4 },
    sourceFirstSlot: 2,
    sourceLastSlot: 3,
  });
});

test('the Bars mode draws one box per bar from its low to its high, hand-computed', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, fourBarAnchors()));
  expect(paint.paths).toEqual([]);
  expectBoxes(paint, [
    { x: 0, high: 50, low: 47 },
    { x: SLOT_WIDTH_PX, high: 53, low: 48 },
    { x: SLOT_WIDTH_PX * 2, high: 54, low: 51 },
    { x: SLOT_WIDTH_PX * 3, high: 52, low: 50 },
  ]);
});

test('the Open-close mode draws each bar from its open to its close', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), mode: 'openClose' };
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, fourBarAnchors(), settings));
  expectBoxes(paint, [
    { x: 0, high: 50, low: 49 },
    { x: SLOT_WIDTH_PX, high: 53, low: 50 },
    // A box stands at least a pixel high, so the last two half-pixel bodies start at their higher price.
    { x: SLOT_WIDTH_PX * 2, high: 53, low: 52 },
    { x: SLOT_WIDTH_PX * 3, high: 52, low: 51 },
  ]);
});

test('a line mode draws one 2 px line through the copied bars', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), mode: 'lineClose' };
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, fourBarAnchors(), settings));
  expect(paint.shapes).toEqual([]);
  expect(paint.paths).toHaveLength(1);
  const [line] = paint.paths;
  expect(line?.color).toBe(BARS_COLOR);
  expect(line?.width).toBe(BARS_WIDTH_PX);
  expect(line?.dash).toEqual([]);
  expect(line?.points.map((point) => point.x)).toEqual([0, SLOT_WIDTH_PX, SLOT_WIDTH_PX * 2, SLOT_WIDTH_PX * 3]);
  expect(line?.points.map((point) => point.y)).toEqual([paneY(50), paneY(53), paneY(52.5), paneY(51.5)]);
});

test('every mode reads the first and last source bar at its own price', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const modes: ReadonlyArray<{ readonly mode: BarsPatternMode; readonly first: number; readonly last: number }> = [
    { mode: 'bars', first: 12, last: 14 },
    { mode: 'openClose', first: 11, last: 12.5 },
    { mode: 'lineClose', first: 11, last: 12.5 },
    { mode: 'lineOpen', first: 10, last: 13 },
    { mode: 'lineHigh', first: 12, last: 14 },
    { mode: 'lineLow', first: 9, last: 12 },
    { mode: 'lineHl2', first: 10.5, last: 13 },
  ];
  for (const { mode, first, last } of modes) {
    const frame = frameOf(host, anchors, { mode, mirrored: false, flipped: false });
    expect(frame.first).toBeCloseTo(first, COORDINATE_DIGITS);
    expect(frame.last).toBeCloseTo(last, COORDINATE_DIGITS);
  }
});

test('Mirrored turns every source price about the middle and draws the copy back to its start price', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const frame = frameOf(host, anchors, { mode: 'bars', mirrored: true, flipped: false });
  expect(frame.first).toBe(13);
  expect(frame.last).toBe(11);
  expect(frame.firstPrice).toBe(52);
  expect(frame.lastPrice).toBe(50);
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), mirrored: true };
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, anchors, settings));
  expectBoxes(paint, [
    { x: 0, high: 55, low: 52 },
    { x: SLOT_WIDTH_PX, high: 54, low: 49 },
    { x: SLOT_WIDTH_PX * 2, high: 51, low: 48 },
    { x: SLOT_WIDTH_PX * 3, high: 52, low: 50 },
  ]);
});

test('Flipped draws the copy’s bars backwards, from the price its last bar stood at', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const frame = frameOf(host, anchors, { mode: 'bars', mirrored: false, flipped: true });
  expect(frame.first).toBe(14);
  expect(frame.last).toBe(12);
  expect(frame.firstPrice).toBe(52);
  expect(frame.lastPrice).toBe(50);
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), flipped: true };
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, anchors, settings));
  expectBoxes(paint, [
    { x: 0, high: 52, low: 50 },
    { x: SLOT_WIDTH_PX, high: 54, low: 51 },
    { x: SLOT_WIDTH_PX * 2, high: 53, low: 48 },
    { x: SLOT_WIDTH_PX * 3, high: 50, low: 47 },
  ]);
});

test('Mirrored and Flipped together draw the copy from its start price to its last', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const frame = frameOf(host, anchors, { mode: 'bars', mirrored: true, flipped: true });
  expect(frame.first).toBe(11);
  expect(frame.last).toBe(13);
  expect(frame.firstPrice).toBe(50);
  expect(frame.lastPrice).toBe(52);
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), mirrored: true, flipped: true };
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, anchors, settings));
  expectBoxes(paint, [
    { x: 0, high: 52, low: 50 },
    { x: SLOT_WIDTH_PX, high: 51, low: 48 },
    { x: SLOT_WIDTH_PX * 2, high: 54, low: 49 },
    { x: SLOT_WIDTH_PX * 3, high: 55, low: 52 },
  ]);
});

test('the two handles sit on the copy’s start and last price and drag it', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const { startHandle, endHandle } = handlesOf(host, anchors);
  expect({ x: startHandle.x, y: startHandle.y }).toEqual({ x: 0, y: paneY(50) });
  expect({ x: endHandle.x, y: endHandle.y }).toEqual({ x: SLOT_WIDTH_PX * 3, y: paneY(52) });

  const movedStart = startHandle.onDrag(anchors, { timeMs: barTimeMs(2), price: 60 }, host.barSeries);
  expectTimePrices(movedStart.slice(0, 2), [
    { timeMs: barTimeMs(2), price: 60 },
    { timeMs: barTimeMs(3), price: 32 },
  ]);
  expect(movedStart.slice(2)).toEqual(anchors.slice(2));

  const movedEnd = endHandle.onDrag(anchors, { timeMs: barTimeMs(1), price: 60 }, host.barSeries);
  expectTimePrices(movedEnd.slice(0, 2), [
    { timeMs: barTimeMs(0), price: 50 },
    { timeMs: barTimeMs(1), price: 85 },
  ]);
  expect(movedEnd.slice(2)).toEqual(anchors.slice(2));

  const crossingStart = startHandle.onDrag(anchors, { timeMs: barTimeMs(4), price: 50 }, host.barSeries);
  expectTimePrices(crossingStart.slice(0, 1), [{ timeMs: barTimeMs(2), price: 50 }]);

  const crossingEnd = endHandle.onDrag(anchors, { timeMs: barTimeMs(0), price: 52 }, host.barSeries);
  expectTimePrices(crossingEnd.slice(1, 2), [{ timeMs: barTimeMs(1), price: 57 }]);
});

test('the first handle moves the whole copy in price while the last price equals the first', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(EQUAL_END_BARS));
  const anchors = fourBarAnchors();
  const frame = frameOf(host, anchors, { mode: 'bars', mirrored: false, flipped: false });
  expect(frame.first).toBe(frame.last);
  const { startHandle, endHandle } = handlesOf(host, anchors);
  expect({ x: startHandle.x, y: startHandle.y }).toEqual({ x: 0, y: paneY(50) });
  expect({ x: endHandle.x, y: endHandle.y }).toEqual({ x: SLOT_WIDTH_PX * 3, y: paneY(50) });

  const movedEnd = endHandle.onDrag(anchors, { timeMs: barTimeMs(2), price: 80 }, host.barSeries);
  expectTimePrices(movedEnd.slice(1, 2), [{ timeMs: barTimeMs(2), price: 57 }]);
  const movedStart = startHandle.onDrag(anchors, { timeMs: barTimeMs(1), price: 60 }, host.barSeries);
  expectTimePrices(movedStart.slice(0, 2), [
    { timeMs: barTimeMs(1), price: 60 },
    { timeMs: barTimeMs(3), price: 67 },
  ]);
});

test('a handle drag with one switch on turns the dragged price back into the copy’s start and end', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors = fourBarAnchors();
  const settings = { ...BARS_PATTERN_SESSION.defaultSettings(), mirrored: true };
  const { startHandle, endHandle } = handlesOf(host, anchors, settings);
  expect({ x: startHandle.x, y: startHandle.y }).toEqual({ x: 0, y: paneY(52) });
  expect({ x: endHandle.x, y: endHandle.y }).toEqual({ x: SLOT_WIDTH_PX * 3, y: paneY(50) });

  const movedStart = startHandle.onDrag(anchors, { timeMs: barTimeMs(1), price: 60 }, host.barSeries);
  expectTimePrices(movedStart.slice(0, 2), [
    { timeMs: barTimeMs(1), price: 50 },
    { timeMs: barTimeMs(3), price: 85 },
  ]);
  expect(movedStart.slice(2)).toEqual(anchors.slice(2));

  const movedEnd = endHandle.onDrag(anchors, { timeMs: barTimeMs(2), price: 60 }, host.barSeries);
  expectTimePrices(movedEnd.slice(0, 2), [
    { timeMs: barTimeMs(0), price: 60 },
    { timeMs: barTimeMs(2), price: 32 },
  ]);
  expect(movedEnd.slice(2)).toEqual(anchors.slice(2));
});

test('a source over a weekend gap copies its bars and its ends stay one slot apart', () => {
  const series = gappedSeriesOf(FOUR_BARS);
  const host = BARS_PATTERN_SESSION.hostOf(series);
  const anchors: GeometricAnchor[] = [
    { timeMs: seriesBarTimeMs(series, 0), price: 50 },
    { timeMs: seriesBarTimeMs(series, 3), price: 57 },
    { timeMs: seriesBarTimeMs(series, 0), price: 0 },
    { timeMs: seriesBarTimeMs(series, 3), price: 0 },
  ];
  const frame = frameOf(host, anchors, { mode: 'bars', mirrored: false, flipped: false });
  expect(frame.bars.map((bar) => ({ high: bar.high, low: bar.low }))).toEqual([
    { high: 50, low: 47 },
    { high: 53, low: 48 },
    { high: 54, low: 51 },
    { high: 52, low: 50 },
  ]);

  const { startHandle } = handlesOf(host, anchors);
  const dragged = startHandle.onDrag(anchors, { timeMs: seriesBarTimeMs(series, 3), price: 50 }, host.barSeries);
  expectTimePrices(dragged.slice(0, 1), [{ timeMs: seriesBarTimeMs(series, 2), price: 50 }]);
});

test('a source that is not loaded paints its card and catches a press on it', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const beforeHistory = patternAnchorsOf(
    { timeMs: barTimeMs(0), price: 50 },
    { timeMs: barTimeMs(3), price: 57 },
    -1,
    3,
  );
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, beforeHistory));
  expect(paint.paths).toEqual([]);
  expect(paint.shapes).toEqual([]);
  expect(paint.texts.map((text) => text.text)).toEqual([MISSING_SOURCE_MESSAGE]);
  const card = paint.boxes[0];
  if (card === undefined) {
    throw new Error('The card of a missing source painted no box.');
  }
  expect(card.left).toBe(0);
  const context = BARS_PATTERN_SESSION.contextOf(host, beforeHistory);
  withMeasuringDocument(() => {
    expect(nearBarsPattern(1, card.top + card.height / 2, context)).toBe(true);
    expect(nearBarsPattern(1, 0, context)).toBe(false);
  });

  const afterHistory = patternAnchorsOf({ timeMs: barTimeMs(0), price: 50 }, { timeMs: barTimeMs(3), price: 57 }, 5, 5);
  const afterPaint = paintedOf(BARS_PATTERN_SESSION.contextOf(host, afterHistory));
  expect(afterPaint.texts.map((text) => text.text)).toEqual([MISSING_SOURCE_MESSAGE]);
});

test('a placed pattern is restored from its record into the same copy', () => {
  const placed = placePattern(seriesOf(FOUR_BARS), 0, 2);
  expect(placed.points).toHaveLength(4);
  const restored = anchorsFromRecord(placed);
  const startPrice = raisedBy(12, placed.host);
  const settings = BARS_PATTERN_SESSION.defaultSettings();
  const paint = paintedOf(BARS_PATTERN_SESSION.contextOf(placed.host, restored, settings, placed.drawingId));
  expectBoxes(paint, [
    { x: 0, high: startPrice, low: startPrice - 3 },
    { x: SLOT_WIDTH_PX, high: startPrice + 3, low: startPrice - 2 },
    { x: SLOT_WIDTH_PX * 2, high: startPrice + 4, low: startPrice + 1 },
  ]);
});

test('a body drag moves the copy and leaves the source bars where they are', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const tool = new barsPatternPlugin.toolClass(host);
  placeDrawingOnSlots(tool, host, [0, 2]);
  const drawingTool = tool as unknown as PointDrawingTool;
  const seam = drawingTool as unknown as BodyDragStartSeam;
  const [placed] = drawingTool.drawings.entries();
  if (placed === undefined) {
    throw new Error('The presses placed no bars pattern to drag.');
  }
  expect(seam.startDrag(placed, null, 0, paneY(50))).toBe(true);
  expect(drawingTool.pointerMove(SLOT_WIDTH_PX, paneY(60))).toBe(true);
  expect(drawingTool.pointerUp('released')).toBe(true);
  const [dragged] = drawingTool.drawings.entries();
  if (dragged === undefined) {
    throw new Error('The drag left no bars pattern to read back.');
  }
  const startPrice = raisedBy(12, host);
  expectTimePrices(dragged.drawing.anchors(), [
    { timeMs: barTimeMs(1), price: startPrice + 10 },
    { timeMs: barTimeMs(3), price: startPrice + 17 },
    { timeMs: barTimeMs(0), price: 11 },
    { timeMs: barTimeMs(2), price: 13.5 },
  ]);
});

test('a press selects a box, a line and the stretch between two neighbouring boxes', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const boxesContext = BARS_PATTERN_SESSION.contextOf(host, fourBarAnchors());
  expect(nearBarsPattern(SLOT_WIDTH_PX, paneY(51), boxesContext)).toBe(true);
  expect(nearBarsPattern(SLOT_WIDTH_PX, paneY(90), boxesContext)).toBe(false);

  // A copy spread wide enough that the gap between two bars stands clear of both of their boxes.
  const wideAnchors = patternAnchorsOf({ timeMs: barTimeMs(0), price: 50 }, { timeMs: barTimeMs(10), price: 57 }, 0, 3);
  const wideContext = BARS_PATTERN_SESSION.contextOf(host, wideAnchors);
  const midpointX = (SLOT_WIDTH_PX * 10) / 6;
  expect(nearBarsPattern(0, paneY(48), wideContext)).toBe(true);
  expect(nearBarsPattern(midpointX, paneY(49.5), wideContext)).toBe(true);
  expect(nearBarsPattern(midpointX, paneY(49.5) - 20, wideContext)).toBe(false);

  const lineContext = BARS_PATTERN_SESSION.contextOf(host, fourBarAnchors(), {
    ...BARS_PATTERN_SESSION.defaultSettings(),
    mode: 'lineClose',
  });
  expect(nearBarsPattern(SLOT_WIDTH_PX / 2, paneY(51.5), lineContext)).toBe(true);
  expect(nearBarsPattern(SLOT_WIDTH_PX / 2, paneY(51.5) - 20, lineContext)).toBe(false);
});

test('the placement preview marks both points with grey verticals and the line between them', () => {
  const host = BARS_PATTERN_SESSION.hostOf(seriesOf(FOUR_BARS));
  const anchors: GeometricAnchor[] = [
    { timeMs: barTimeMs(0), price: 40 },
    { timeMs: barTimeMs(2), price: 60 },
  ];
  const context = { ...BARS_PATTERN_SESSION.contextOf(host, anchors), isPreview: true };
  const paint = paintedOf(context);
  expect(paint.paths).toHaveLength(3);
  expect(paint.paths.map((path) => path.color)).toEqual([PREVIEW_COLOR, PREVIEW_COLOR, PREVIEW_COLOR]);
  expect(paint.paths.map((path) => path.width)).toEqual([PREVIEW_WIDTH_PX, PREVIEW_WIDTH_PX, PREVIEW_WIDTH_PX]);
  expect(paint.paths[0]?.points).toEqual([
    { x: 0, y: 0 },
    { x: 0, y: paneHeightOf(host) },
  ]);
  expect(paint.paths[1]?.points).toEqual([
    { x: SLOT_WIDTH_PX * 2, y: 0 },
    { x: SLOT_WIDTH_PX * 2, y: paneHeightOf(host) },
  ]);
  expect(paint.paths[2]?.points).toEqual([
    { x: 0, y: paneY(40) },
    { x: SLOT_WIDTH_PX * 2, y: paneY(60) },
  ]);
});
