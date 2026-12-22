import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type {
  ChartDrawingPaintTarget,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import {
  anchoredVwapHandles,
  anchoredVwapPlugin,
  paintAnchoredVwap,
} from '../src/features/tools/anchoredVwap/anchoredVwapPlugin';
import { anchorFromPointer, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readFillStyle, readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { SOURCE_INPUT } from '../src/features/indicators/indicatorInputs';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { createBarToolSession, paneSeriesOf, placeDrawingOnSlots } from './helpers/barToolSession';
import { createPreviewToolHost, expectEachPluginBuildsItsTool } from './helpers/fakeToolHost';
import {
  PANE_HEIGHT_PX,
  SLOT_WIDTH_PX,
  recordingCanvas,
  type PaintedPath,
  type PaneBar,
  type PanePriceAxis,
  type PaneSeries,
  type RecordedPaint,
} from './helpers/positionPane';

/**
 * The anchored VWAP tool: the running sums of its bars, the bands they place, the card of a missing
 * history, the presses that select it and the handle that moves its anchor. Pure Node, no browser: every
 * check drives the tool, its paint or its pure geometry.
 */

/** The pane's price mapping: prices span 0 to 400, so a price sits that many pixels above its bottom edge. */
const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** The first bar's instant, the bar length of the test's series, and how far a bar reaches past its price. */
const FIRST_BAR_SECONDS = 1_700_000_000;
const BAR_SECONDS = 60;
const SOURCE_SPREAD = 2;

/** How many closed bars a long history holds: enough that re-summing all of them at a paint would show. */
const LONG_HISTORY_CLOSED_BARS = 5000;

/** The message the drawing shows while its anchor sits before the loaded history. */
const BEFORE_HISTORY_MESSAGE = 'Anchored VWAP starts before the loaded history';

/** The colours the rows start with, and the drawing the checks paint under. */
const VWAP_COLOR = '#2962ff';
const BAND_ONE_COLOR = '#4caf50';
const BAND_TWO_COLOR = '#808000';
const BAND_THREE_COLOR = '#089981';
const TEST_DRAWING_ID = 'anchored-vwap-1';

/** The session the checks drive the anchored VWAP with: the host it sits on, its defaults and its contexts. */
const VWAP_SESSION = createBarToolSession(anchoredVwapPlugin, PANE_PRICE_AXIS, TEST_DRAWING_ID);

/** An anchored VWAP placed by one press on a bar slot: the host it sits on, its drawing and its anchors. */
interface PlacedVwap {
  readonly host: ChartToolHost;
  readonly drawings: NonNullable<ChartTool['drawings']>;
  readonly drawingId: string;
  readonly anchors: readonly GeometricAnchor[];
}

/** The instant the bar at a slot of the test's series prints at, in whole milliseconds. */
function barTimeMs(slot: number): number {
  return (FIRST_BAR_SECONDS + slot * BAR_SECONDS) * MS_PER_SECOND;
}

/** The one anchor of an anchored VWAP placed on the bar at a slot. */
function timeAnchor(slot: number): GeometricAnchor {
  return { timeMs: barTimeMs(slot) };
}

/** Where a price sits on the test's pane. */
function paneY(price: number): number {
  return PANE_HEIGHT_PX - price;
}

/** One bar of the test's series at a bar slot: its (H+L+C)/3 is the price it is given. */
function barAt(slot: number, price: number, volume: number): PaneBar {
  return {
    time: FIRST_BAR_SECONDS + slot * BAR_SECONDS,
    open: price,
    high: price + SOURCE_SPREAD,
    low: price - SOURCE_SPREAD,
    close: price,
    volume,
  };
}

/** One bar whose volume records the slot it was read from, so a paint that re-sums closed bars shows. */
function countedBarAt(slot: number, price: number, volumeReadSlots: number[]): PaneBar {
  return {
    ...barAt(slot, price, 1),
    get volume(): number {
      volumeReadSlots.push(slot);
      return 1;
    },
  };
}

/** A chart series of the test's bars, a bar length apart from its first bar's instant. */
function seriesOf(bars: readonly PaneBar[]): PaneSeries {
  return paneSeriesOf(bars, BAR_SECONDS);
}

/** A chart host over a series: the pane's bar and price mapping, and callbacks none of these checks read. */
function vwapHostOf(series: PaneSeries): ChartToolHost {
  return VWAP_SESSION.hostOf(series);
}

/** The settings an anchored VWAP with no stored values paints from: the defaults its record declares. */
function defaultSettingsOf(): SettingValues {
  return VWAP_SESSION.defaultSettings();
}

/** The context an anchored VWAP paints, hits and offers handles in. */
function vwapContextOf(
  host: ChartToolHost,
  anchors: readonly GeometricAnchor[],
  settings?: SettingValues,
  drawingId?: string,
): GeometricDrawingContext {
  return VWAP_SESSION.contextOf(host, anchors, settings, drawingId);
}

/** An anchored VWAP placed by one press on a bar slot, failing loudly while the press placed none. */
function placeVwap(series: PaneSeries, slot: number): PlacedVwap {
  const host = VWAP_SESSION.hostOf(series);
  const placed = placeDrawingOnSlots(new anchoredVwapPlugin.toolClass(host), host, [slot]);
  return { host, drawings: placed.drawings, drawingId: placed.drawingId, anchors: [timeAnchor(slot)] };
}

/** Paints an anchored VWAP context into a recording canvas. */
function paintedVwapOf(context: GeometricDrawingContext): RecordedPaint {
  const paint = recordingCanvas();
  paintAnchoredVwap({ context: paint.context } as unknown as ChartDrawingPaintTarget, context);
  return paint;
}

/** One painted path of a record, failing loudly while the paint drew fewer paths than the check reads. */
function pathOf(paint: RecordedPaint, index: number): PaintedPath {
  const path = paint.paths[index];
  if (path === undefined) {
    throw new Error(`The paint drew no path at ${index}.`);
  }
  return path;
}

/** Asserts the pane ys of a painted line, in order, against the prices the line stands at. */
function expectLinePrices(points: readonly PanePoint[], prices: readonly number[]): void {
  expect(points).toHaveLength(prices.length);
  prices.forEach((price, index) => {
    expect(points[index]?.y).toBeCloseTo(paneY(price), 6);
  });
}

/** The four bars the band checks count: one bar a minute apart, a volume of one each. */
function fourBars(): readonly PaneBar[] {
  return [barAt(0, 10, 1), barAt(1, 12, 1), barAt(2, 14, 1), barAt(3, 16, 1)];
}

test('the anchored VWAP plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool([anchoredVwapPlugin], () => createPreviewToolHost());
});

test('one press places an anchored VWAP whose record holds the bar it was pressed over', () => {
  const series = seriesOf([barAt(0, 10, 1), barAt(1, 12, 1)]);
  const tool = new anchoredVwapPlugin.toolClass(vwapHostOf(series));
  tool.pointerDown?.(SLOT_WIDTH_PX, 0, 'startNewDrawing');
  tool.pointerUp?.('released');
  expect(tool.drawings?.drawingIds()).toHaveLength(1);
  expect(tool.drawings?.exportRecords()[0]?.points).toEqual([{ timeMs: barTimeMs(1), price: null }]);
});

test('an anchored VWAP with no stored settings paints in the defaults its record declares', () => {
  const settings = defaultSettingsOf();
  expect(settings[SOURCE_INPUT]).toBe('hlc3');
  expect(settings['bandsMode']).toBe('standardDeviation');
  expect(settings['bandMultiplier1']).toBe(1);
  expect(settings['bandMultiplier2']).toBe(2);
  expect(settings['bandMultiplier3']).toBe(3);
  expect(readLineStyle(settings, 'vwap')).toEqual({ visible: true, color: VWAP_COLOR, width: 1, style: 'solid' });
  expect(readLineStyle(settings, 'band1')).toEqual({
    visible: true,
    color: BAND_ONE_COLOR,
    width: 1,
    style: 'solid',
  });
  expect(readLineStyle(settings, 'band2')).toEqual({
    visible: false,
    color: BAND_TWO_COLOR,
    width: 1,
    style: 'solid',
  });
  expect(readLineStyle(settings, 'band3')).toEqual({
    visible: false,
    color: BAND_THREE_COLOR,
    width: 1,
    style: 'solid',
  });
  expect(readFillStyle(settings, 'band1Background').color).toBe(withOpacityPercent(BAND_ONE_COLOR, 5));
});

test('the VWAP and its shown band are hand-computed over four bars', () => {
  const host = vwapHostOf(seriesOf(fourBars()));
  const paint = paintedVwapOf(vwapContextOf(host, [timeAnchor(0)]));
  // The bands are painted before the VWAP, and only the first band is shown by default.
  expect(paint.paths.map((path) => path.color)).toEqual([BAND_ONE_COLOR, BAND_ONE_COLOR, VWAP_COLOR]);
  const vwapLine = pathOf(paint, 2);
  expect(vwapLine.width).toBe(1);
  expect(vwapLine.dash).toEqual([]);
  expect(vwapLine.points.map((point) => point.x)).toEqual([0, SLOT_WIDTH_PX, SLOT_WIDTH_PX * 2, SLOT_WIDTH_PX * 3]);
  expectLinePrices(vwapLine.points, [10, 11, 12, 13]);
  expectLinePrices(pathOf(paint, 0).points, [10, 12, 12 + Math.sqrt(8 / 3), 13 + Math.sqrt(5)]);
  expectLinePrices(pathOf(paint, 1).points, [10, 10, 12 - Math.sqrt(8 / 3), 13 - Math.sqrt(5)]);
  expect(paint.shapes).toHaveLength(1);
  expect(paint.shapes[0]?.color).toBe(withOpacityPercent(BAND_ONE_COLOR, 5));
  expect(paint.shapes[0]?.points).toHaveLength(8);
});

test('an anchored VWAP counts hlcc4 as its close twice against the high and low', () => {
  const bars = [{ ...barAt(0, 10, 1), high: 12, low: 8, close: 11 }, barAt(1, 10, 0)];
  const settings = { ...defaultSettingsOf(), [SOURCE_INPUT]: 'hlcc4' };
  const paint = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), [timeAnchor(0)], settings));
  expectLinePrices(pathOf(paint, 2).points, [10.5, 10.5]);
});

test('percentage bands stand a percent of the VWAP above and below it', () => {
  const host = vwapHostOf(seriesOf(fourBars()));
  const settings = { ...defaultSettingsOf(), bandsMode: 'percentage' };
  const paint = paintedVwapOf(vwapContextOf(host, [timeAnchor(0)], settings));
  expectLinePrices(pathOf(paint, 0).points, [10.1, 11.11, 12.12, 13.13]);
  expectLinePrices(pathOf(paint, 1).points, [9.9, 10.89, 11.88, 12.87]);
  expectLinePrices(pathOf(paint, 2).points, [10, 11, 12, 13]);
});

test('a band multiplier input is a decimal field from 0 with no upper limit', () => {
  const multiplierInput = anchoredVwapPlugin.inputs?.find((input) => input.id === 'bandMultiplier1');
  expect(multiplierInput).toMatchObject({ kind: 'float', minValue: 0, step: 0.1 });
  expect(multiplierInput).not.toHaveProperty('maxValue');
});

test('a band multiplier of 1.5 places its band one and a half deviations either side of the VWAP', () => {
  const multiplier = 1.5;
  const host = vwapHostOf(seriesOf(fourBars()));
  const settings = { ...defaultSettingsOf(), bandMultiplier1: multiplier };
  const paint = paintedVwapOf(vwapContextOf(host, [timeAnchor(0)], settings));
  const upper = [10, 11 + multiplier, 12 + multiplier * Math.sqrt(8 / 3), 13 + multiplier * Math.sqrt(5)];
  const lower = [10, 11 - multiplier, 12 - multiplier * Math.sqrt(8 / 3), 13 - multiplier * Math.sqrt(5)];
  expectLinePrices(pathOf(paint, 0).points, upper);
  expectLinePrices(pathOf(paint, 1).points, lower);
  expectLinePrices(pathOf(paint, 2).points, [10, 11, 12, 13]);
});

test('a zero-volume start leaves the line starting at the first bar with volume', () => {
  const bars = [barAt(0, 10, 0), barAt(1, 12, 2), barAt(2, 14, 0), barAt(3, 16, 1)];
  const paint = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), [timeAnchor(0)]));
  const vwapLine = pathOf(paint, 2);
  expect(vwapLine.points.map((point) => point.x)).toEqual([SLOT_WIDTH_PX, SLOT_WIDTH_PX * 2, SLOT_WIDTH_PX * 3]);
  expectLinePrices(vwapLine.points, [12, 12, 40 / 3]);
});

test('the newest bar is added on top once, as its price moves and as bars arrive', () => {
  const bars = [...fourBars()];
  const anchors = [timeAnchor(0)];
  const firstPaint = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), anchors));
  expectLinePrices(pathOf(firstPaint, 2).points, [10, 11, 12, 13]);

  bars[3] = barAt(3, 22, 1);
  const movedPaint = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), anchors));
  expectLinePrices(pathOf(movedPaint, 2).points, [10, 11, 12, 14.5]);

  bars.push(barAt(4, 18, 1));
  const grownPaint = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), anchors));
  expectLinePrices(pathOf(grownPaint, 2).points, [10, 11, 12, 14.5, 15.2]);
});

test('a paint over 5000 closed bars after one new bar counts that bar alone', () => {
  const volumeReadSlots: number[] = [];
  const bars: PaneBar[] = [];
  for (let slot = 0; slot <= LONG_HISTORY_CLOSED_BARS; slot += 1) {
    bars.push(countedBarAt(slot, 10, volumeReadSlots));
  }
  const anchors = [timeAnchor(0)];
  paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), anchors));
  volumeReadSlots.length = 0;

  bars.push(countedBarAt(bars.length, 10, volumeReadSlots));
  const grown = paintedVwapOf(vwapContextOf(vwapHostOf(seriesOf(bars)), anchors));
  expect(volumeReadSlots).toEqual([LONG_HISTORY_CLOSED_BARS]);
  const vwapLine = pathOf(grown, 2);
  expect(vwapLine.points[vwapLine.points.length - 1]?.y).toBeCloseTo(paneY(10), 6);
});

test('an anchor before the history paints its card and its line once the older bars arrive', () => {
  const anchors = [timeAnchor(-1)];
  const recent = seriesOf(fourBars());
  const card = paintedVwapOf(vwapContextOf(vwapHostOf(recent), anchors));
  expect(card.paths).toEqual([]);
  expect(card.shapes).toEqual([]);
  expect(card.texts.map((text) => text.text)).toEqual([BEFORE_HISTORY_MESSAGE]);
  const box = card.boxes[0];
  expect(box?.left).toBe(0);
  expect((box?.top ?? 0) + (box?.height ?? 0) / 2).toBeCloseTo(PANE_HEIGHT_PX / 2, 6);

  const older = seriesOf([barAt(-1, 8, 1), ...fourBars()]);
  const line = paintedVwapOf(vwapContextOf(vwapHostOf(older), anchors));
  expect(line.texts).toEqual([]);
  expectLinePrices(pathOf(line, 2).points, [8, 9, 10, 11, 12]);
});

test('a press selects within the tolerance of the VWAP or a shown band line, never on a background', () => {
  const series = seriesOf([barAt(0, 10, 1), barAt(1, 60, 1), barAt(2, 60, 1)]);
  const placed = placeVwap(series, 0);
  const hits = (x: number, y: number): boolean => placed.drawings.hits(placed.drawingId, x, y);
  expect(hits(SLOT_WIDTH_PX, paneY(35))).toBe(true);
  expect(hits(SLOT_WIDTH_PX, paneY(60))).toBe(true);
  expect(hits(SLOT_WIDTH_PX, paneY(10))).toBe(true);
  // Inside the first band, clear of the VWAP and of both of its lines.
  expect(hits(SLOT_WIDTH_PX * 2, paneY(55))).toBe(false);
});

test('the handle sits on the VWAP at the anchor bar and drags the anchor to another bar', () => {
  const placed = placeVwap(seriesOf(fourBars()), 0);
  const context = vwapContextOf(placed.host, placed.anchors, defaultSettingsOf(), placed.drawingId);
  const [handle] = anchoredVwapHandles(context);
  if (handle === undefined) {
    throw new Error('The selected anchored VWAP offers no handle to drag.');
  }
  expect({ x: handle.x, y: handle.y }).toEqual({ x: 0, y: paneY(10) });
  const target = anchorFromPointer(placed.host, SLOT_WIDTH_PX * 2, 0, 'time');
  if (target === null) {
    throw new Error('The pane point names no anchor to drag the handle to.');
  }
  expect(handle.onDrag(placed.anchors, target, placed.host.barSeries)).toEqual([{ timeMs: barTimeMs(2) }]);
});
