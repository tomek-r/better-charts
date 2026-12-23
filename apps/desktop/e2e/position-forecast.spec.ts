import { expect, test } from '@playwright/test';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import type { ChartDrawingRules } from '../src/features/chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type {
  ChartDrawingPaintTarget,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { anchorFromPointer, fromDrawingPoint, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readFillStyle, readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricHandle } from '../src/features/tools/geometry/pointDrawingTool';
import {
  barAtOf,
  forecastDirectionOf,
  forecastOutcomeOf,
  type ForecastTarget,
} from '../src/features/tools/forecast/forecastResult';
import {
  forecastCardBoxes,
  forecastCurvePoints,
  forecastHandles,
  type ForecastCardSizes,
  type ForecastPane,
} from '../src/features/tools/forecast/positionForecastGeometry';
import { paintPositionForecast, positionForecastPlugin } from '../src/features/tools/forecast/positionForecastPlugin';
import type { PriceBar } from '../src/features/tools/positions/positionOutcome';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { expectEachPluginBuildsItsTool, FAKE_SYMBOL } from './helpers/fakeToolHost';
import {
  PANE_HEIGHT_PX,
  PANE_WIDTH_PX,
  SECONDS_PER_DAY,
  SLOT_WIDTH_PX,
  paneHostAxesOf,
  recordingCanvas,
  type PanePriceAxis,
  type RecordedPaint,
} from './helpers/positionPane';

/**
 * The position forecast tool: the outcome the bars settle, the quarter ellipse and its arrowhead, the source,
 * forecast and outcome cards' rows and places, their hold inside the pane, the defaults a record resolves and
 * the drag of either handle. Pure Node, no browser: every check drives the tool or its pure functions.
 */

/** The bar length the checks print their bars at unless they name another: one whole minute. */
const BAR_SECONDS = 60;

/** The UTC instant the first bar sits at, so the labels the fake chart writes read the same on every machine. */
const BASE_TIME_MS = Date.UTC(2024, 0, 15, 9, 30);
const FIRST_BAR_SECONDS = BASE_TIME_MS / MS_PER_SECOND;

/** Where an ISO instant holds its date, and where the clock time that follows the separator sits. */
const ISO_DATE_END = 10;
const ISO_TIME_START = 11;
const ISO_TIME_END = 16;

/** The bar slots the forecast's two anchors sit on, and the two price levels the checks forecast to and from. */
const SOURCE_SLOT = 1;
const FORECAST_SLOT = 4;
const SOURCE_PRICE = 100;
const HIGHER_PRICE = 150;
const LOWER_PRICE = 100;

/** The two pane points of an up forecast, and of a down forecast from 150 to 100. */
const UP_SOURCE: PanePoint = { x: SOURCE_SLOT * SLOT_WIDTH_PX, y: PANE_HEIGHT_PX - SOURCE_PRICE };
const UP_FORECAST: PanePoint = { x: FORECAST_SLOT * SLOT_WIDTH_PX, y: PANE_HEIGHT_PX - HIGHER_PRICE };
const DOWN_SOURCE: PanePoint = { x: SOURCE_SLOT * SLOT_WIDTH_PX, y: PANE_HEIGHT_PX - HIGHER_PRICE };
const DOWN_FORECAST: PanePoint = { x: FORECAST_SLOT * SLOT_WIDTH_PX, y: PANE_HEIGHT_PX - LOWER_PRICE };

/** The ids of the handles a selected forecast offers. */
const SOURCE_HANDLE_ID = 'source';
const FORECAST_HANDLE_ID = 'forecast';

/** The rows and boxes a default forecast writes in the recording canvas: its cards' measured sizes. */
const DEFAULT_TEXT_COLOR = '#ffffff';
const FORECAST_COLOR = '#2962ff';
const SUCCESS_COLOR = '#4caf50';
const FAILURE_COLOR = '#f23645';

/** One hand-made bar: the seconds it prints at and the range it spans. */
interface HandBar {
  readonly timeSeconds: number;
  readonly high: number;
  readonly low: number;
}

/** A bar at one slot of the check's series, spanning `low` to `high`. */
function barAtSlotOf(slot: number, low: number, high: number, intervalSeconds = BAR_SECONDS): HandBar {
  return { timeSeconds: FIRST_BAR_SECONDS + slot * intervalSeconds, high, low };
}

/** The instant a bar of the check's series sits at, in whole milliseconds. */
function barTimeMsAt(slot: number, intervalSeconds = BAR_SECONDS): number {
  return BASE_TIME_MS + slot * intervalSeconds * MS_PER_SECOND;
}

/** The label the fake chart writes for an instant: its UTC date, and the clock time on bars shorter than a day. */
function fakeTimeLabelOf(timeMs: number, intervalSeconds: number): string {
  const iso = new Date(timeMs).toISOString();
  const date = iso.slice(0, ISO_DATE_END);
  if (intervalSeconds >= SECONDS_PER_DAY) {
    return date;
  }
  return `${date} ${iso.slice(ISO_TIME_START, ISO_TIME_END)}`;
}

/** Six one-minute bars whose bar at the forecast's slot rises `forecastHigh`. */
function upBarsOf(forecastHigh: number): HandBar[] {
  return [
    barAtSlotOf(0, 90, 120),
    barAtSlotOf(1, 90, 120),
    barAtSlotOf(2, 90, 120),
    barAtSlotOf(3, 90, 120),
    barAtSlotOf(FORECAST_SLOT, 100, forecastHigh),
    barAtSlotOf(5, 100, 160),
  ];
}

/** Six one-minute bars whose bar at the forecast's slot falls `forecastLow`. */
function downBarsOf(forecastLow: number): HandBar[] {
  return [
    barAtSlotOf(0, 90, 160),
    barAtSlotOf(1, 90, 160),
    barAtSlotOf(2, 90, 160),
    barAtSlotOf(3, 90, 160),
    barAtSlotOf(FORECAST_SLOT, forecastLow, 110),
    barAtSlotOf(5, 90, 160),
  ];
}

/** The pane's price mapping: prices span 0 to 400, so a price sits that many pane pixels above the bottom. */
const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** A chart host over the bars a check hands it: the pane's bar and price mappings, and the chart's time labels. */
function forecastHostOf(bars: readonly HandBar[], intervalSeconds = BAR_SECONDS): ChartToolHost {
  const seriesBars = bars.map(({ timeSeconds, high, low }) => ({
    time: timeSeconds,
    open: low,
    high,
    low,
    close: high,
    volume: 0,
  }));
  const series = { bars: seriesBars, intervalSeconds, firstBarSeconds: FIRST_BAR_SECONDS };
  return {
    ...paneHostAxesOf(series, PANE_PRICE_AXIS),
    currentMarket: { symbol: () => FAKE_SYMBOL, quote: () => undefined },
    formatTimeLabel: (timeMs: number) => fakeTimeLabelOf(timeMs, intervalSeconds),
    requestRepaint: () => undefined,
    returnToDefaultTool: () => undefined,
    drawingShownOnTimeframe: () => true,
    notifyError: () => undefined,
    drawingPlaced: () => undefined,
    drawingsChanged: () => undefined,
  } as unknown as ChartToolHost;
}

/** The same host on a chart whose time axis labels nothing: the cards then write their prices alone. */
function forecastHostWithoutTimeLabels(bars: readonly HandBar[]): ChartToolHost {
  const host = forecastHostOf(bars);
  delete host.formatTimeLabel;
  return host;
}

/** The drawings a forecast tool holds: a tool that placed no forecast has none to read. */
type ForecastDrawings = NonNullable<ChartTool['drawings']>;

/** One forecast placed by two presses: the tool that holds it, the host it sits on and its anchors. */
interface PlacedForecast {
  readonly tool: ChartTool;
  readonly host: ChartToolHost;
  readonly drawingId: string;
  readonly anchors: readonly GeometricAnchor[];
}

/** The drawings of a tool that placed a forecast. */
function drawingsAfterPlacement(tool: ChartTool): ForecastDrawings {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('The forecast tool holds no drawings, so the forecast cannot be read.');
  }
  return drawings;
}

/** One press and its release on the pane, the way the user places one anchor of a forecast. */
function pressAnchor(tool: ChartTool, point: PanePoint): void {
  tool.pointerDown?.(point.x, point.y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The anchor a stored point holds, for a forecast whose every anchor carries a time and a price. */
function storedAnchorOf(point: ChartDrawingPoint): GeometricAnchor {
  const anchor = fromDrawingPoint(point, 'timePrice');
  if (anchor === undefined) {
    throw new Error('A stored forecast anchor carries no time and no price.');
  }
  return anchor;
}

/** A forecast placed with one press for each of its anchors. */
function placeForecast(host: ChartToolHost, source: PanePoint, forecast: PanePoint): PlacedForecast {
  const tool = new positionForecastPlugin.toolClass(host);
  pressAnchor(tool, source);
  pressAnchor(tool, forecast);
  const drawings = drawingsAfterPlacement(tool);
  const [drawingId] = drawings.drawingIds();
  if (drawingId === undefined) {
    throw new Error('The two presses placed no forecast to check.');
  }
  const record = drawings.exportRecords().find((candidate) => candidate.id === drawingId);
  if (record === undefined) {
    throw new Error('The tool holds no drawing under the id the presses reported.');
  }
  return { tool, host, drawingId, anchors: record.points.map(storedAnchorOf) };
}

/** The drawing rules a plugin declares, which a drawing's stored settings are resolved through. */
function drawingRulesOf(plugin: ChartToolPlugin<string>): ChartDrawingRules {
  const { inputs, styles, points } = plugin;
  if (inputs === undefined || styles === undefined || points === undefined) {
    throw new Error('The forecast tool declares no rules to resolve its settings from.');
  }
  return { inputs, styles, points };
}

/** The settings a forecast with no stored values paints from: the defaults its record declares. */
function resolvedSettingsOf(plugin: ChartToolPlugin<string>): SettingValues {
  return resolveSettingValues(drawingRulesOf(plugin), undefined);
}

/** The drawing context a forecast paint check hands the painter. */
function forecastContextOf(placed: PlacedForecast, settings: SettingValues): GeometricDrawingContext {
  return {
    host: placed.host,
    drawingId: placed.drawingId,
    anchors: placed.anchors,
    settings,
    selected: false,
    hovered: false,
    isPreview: false,
  };
}

/** Paints one placed forecast into a recording canvas and answers what it wrote. */
function paintedForecastOf(placed: PlacedForecast, settings: SettingValues): RecordedPaint {
  const paint = recordingCanvas();
  const target = { context: paint.context } as unknown as ChartDrawingPaintTarget;
  paintPositionForecast(target, forecastContextOf(placed, settings));
  return paint;
}

/** The texts a forecast's cards wrote, in the order they were painted. */
function cardRowsOf(paint: RecordedPaint): readonly string[] {
  return paint.texts.map((text) => text.text);
}

/** A hand-made bar the pure outcome rule reads: only its range matters. */
function barOf(low: number, high: number): PriceBar {
  return { low, high };
}

/** A forecast target on the second bar of a hand-made series. */
const UP_TARGET: ForecastTarget = { barIndex: 1, price: 120, direction: 'up' };
const DOWN_TARGET: ForecastTarget = { barIndex: 1, price: 80, direction: 'down' };

test('the forecast plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool([positionForecastPlugin], () => forecastHostOf([barAtSlotOf(0, 90, 120)]));
});

test('two presses commit the source and the forecast anchors on bar times and prices', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  expect(placed.anchors).toEqual([
    { timeMs: barTimeMsAt(SOURCE_SLOT), price: SOURCE_PRICE },
    { timeMs: barTimeMsAt(FORECAST_SLOT), price: HIGHER_PRICE },
  ]);
});

test('a forecast calls the price up when its forecast price is above its source and down otherwise', () => {
  expect(forecastDirectionOf(100, 150)).toBe('up');
  expect(forecastDirectionOf(150, 100)).toBe('down');
  expect(forecastDirectionOf(100, 100)).toBe('down');
});

test('an up forecast comes true when its bar high reaches its price and fails on an older bar without it', () => {
  const reached = [barOf(90, 100), barOf(110, 121), barOf(100, 110)];
  expect(forecastOutcomeOf(UP_TARGET, reached.length - 1, barAtOf(reached))).toBe('success');
  const missed = [barOf(90, 100), barOf(110, 119), barOf(100, 110)];
  expect(forecastOutcomeOf(UP_TARGET, missed.length - 1, barAtOf(missed))).toBe('failure');
});

test('a down forecast comes true when its bar low reaches its price and fails on an older bar without it', () => {
  const reached = [barOf(90, 100), barOf(79, 85), barOf(100, 110)];
  expect(forecastOutcomeOf(DOWN_TARGET, reached.length - 1, barAtOf(reached))).toBe('success');
  const missed = [barOf(90, 100), barOf(81, 85), barOf(100, 110)];
  expect(forecastOutcomeOf(DOWN_TARGET, missed.length - 1, barAtOf(missed))).toBe('failure');
});

test('an up or down forecast whose bar reached nothing waits while it is the newest bar', () => {
  const upBars = [barOf(90, 100), barOf(110, 119)];
  expect(forecastOutcomeOf(UP_TARGET, upBars.length - 1, barAtOf(upBars))).toBe('waiting');
  const downBars = [barOf(90, 100), barOf(81, 85)];
  expect(forecastOutcomeOf(DOWN_TARGET, downBars.length - 1, barAtOf(downBars))).toBe('waiting');
});

test('an up or down forecast whose bar has not printed yet waits', () => {
  const bars = [barOf(90, 100)];
  const upWaiting: ForecastTarget = { ...UP_TARGET, barIndex: 2 };
  const downWaiting: ForecastTarget = { ...DOWN_TARGET, barIndex: 2 };
  expect(forecastOutcomeOf(upWaiting, bars.length - 1, barAtOf(bars))).toBe('waiting');
  expect(forecastOutcomeOf(downWaiting, bars.length - 1, barAtOf(bars))).toBe('waiting');
});

test('a forecast whose slot lies before the loaded history is unknown', () => {
  const bars = [barOf(90, 100), barOf(110, 121)];
  const beforeHistory: ForecastTarget = { ...UP_TARGET, barIndex: -1 };
  expect(forecastOutcomeOf(beforeHistory, bars.length - 1, barAtOf(bars))).toBe('unknown');
});

test('the forecast curve is the quarter ellipse between its source and forecast with an arrowhead at its end', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  const [curve] = paint.paths;
  if (curve === undefined) {
    throw new Error('The forecast painted no curve.');
  }
  expect(curve.points[0]).toEqual(UP_SOURCE);
  expect(curve.points[curve.points.length - 1]).toEqual(UP_FORECAST);
  for (const point of curve.points) {
    const across = (point.x - UP_SOURCE.x) / (UP_FORECAST.x - UP_SOURCE.x);
    const down = (point.y - UP_FORECAST.y) / (UP_FORECAST.y - UP_SOURCE.y);
    expect(across * across + down * down).toBeCloseTo(1, 6);
  }
  expect(curve.color).toBe(FORECAST_COLOR);
  expect(curve.width).toBe(2);
  expect(curve.dash).toEqual([]);
  expect(paint.shapes).toHaveLength(1);
  expect(paint.shapes[0]?.points[0]).toEqual(UP_FORECAST);
  expect(paint.shapes[0]?.color).toBe(FORECAST_COLOR);
});

test('a press on the forecast curve selects it and one clear of it misses', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const drawings = drawingsAfterPlacement(placed.tool);
  const pane: ForecastPane = { source: UP_SOURCE, forecast: UP_FORECAST };
  const curve = forecastCurvePoints(pane);
  const onCurve = curve[Math.floor(curve.length / 2)];
  if (onCurve === undefined) {
    throw new Error('The forecast curve has no middle point to press.');
  }
  expect(drawings.hits(placed.drawingId, onCurve.x, onCurve.y)).toBe(true);
  expect(drawings.hits(placed.drawingId, pane.source.x, pane.forecast.y)).toBe(false);
});

test('an up forecast writes its source, forecast and outcome cards clear of its points', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  expect(cardRowsOf(paint)).toEqual([
    '100.00',
    '2024-01-15 09:31',
    '+50.00 (+50.00%) in 3m',
    '150.00, 2024-01-15 09:34',
    'Success',
  ]);
  expect(paint.texts.every((text) => text.color === DEFAULT_TEXT_COLOR)).toBe(true);
  expect(paint.boxes).toEqual([
    { left: 0, top: 311, width: 96, height: 38, color: FORECAST_COLOR },
    { left: 12, top: 201, width: 136, height: 38, color: FORECAST_COLOR },
    { left: 54.5, top: 167, width: 51, height: 23, color: SUCCESS_COLOR },
  ]);
});

test('a down forecast places its cards on the far sides and writes the fall in its change row', () => {
  const placed = placeForecast(forecastHostOf(downBarsOf(90)), DOWN_SOURCE, DOWN_FORECAST);
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  expect(cardRowsOf(paint)).toEqual([
    '150.00',
    '2024-01-15 09:31',
    '−50.00 (−33.33%) in 3m',
    '100.00, 2024-01-15 09:34',
    'Success',
  ]);
  expect(paint.boxes).toEqual([
    { left: 0, top: 201, width: 96, height: 38, color: FORECAST_COLOR },
    { left: 12, top: 311, width: 136, height: 38, color: FORECAST_COLOR },
    { left: 54.5, top: 360, width: 51, height: 23, color: SUCCESS_COLOR },
  ]);
});

test('a daily chart writes no time of day in its forecast cards', () => {
  const dailyBars = [
    barAtSlotOf(0, 90, 120, SECONDS_PER_DAY),
    barAtSlotOf(1, 90, 120, SECONDS_PER_DAY),
    barAtSlotOf(2, 90, 120, SECONDS_PER_DAY),
    barAtSlotOf(3, 90, 120, SECONDS_PER_DAY),
    barAtSlotOf(FORECAST_SLOT, 100, 155, SECONDS_PER_DAY),
    barAtSlotOf(5, 100, 160, SECONDS_PER_DAY),
  ];
  const placed = placeForecast(forecastHostOf(dailyBars, SECONDS_PER_DAY), UP_SOURCE, UP_FORECAST);
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  expect(cardRowsOf(paint)).toEqual([
    '100.00',
    '2024-01-16',
    '+50.00 (+50.00%) in 3d',
    '150.00, 2024-01-19',
    'Success',
  ]);
});

test('a forecast on a chart with no time axis writes its prices alone', () => {
  const placed = placeForecast(forecastHostWithoutTimeLabels(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  expect(cardRowsOf(paint)).toEqual(['100.00', '+50.00 (+50.00%) in 3m', '150.00', 'Success']);
});

test('the outcome card stays away while the forecast waits and turns red once it failed', () => {
  const settings = resolvedSettingsOf(positionForecastPlugin);
  const waitingNewest = upBarsOf(140).slice(0, FORECAST_SLOT + 1);
  const waiting = paintedForecastOf(placeForecast(forecastHostOf(waitingNewest), UP_SOURCE, UP_FORECAST), settings);
  expect(waiting.boxes).toHaveLength(2);
  expect(cardRowsOf(waiting)).not.toContain('Success');

  const failed = paintedForecastOf(placeForecast(forecastHostOf(upBarsOf(140)), UP_SOURCE, UP_FORECAST), settings);
  expect(failed.boxes.map((box) => box.color)).toEqual([FORECAST_COLOR, FORECAST_COLOR, FAILURE_COLOR]);
  expect(cardRowsOf(failed)).toContain('Failure');
});

test('a forecast whose bar lies past the newest bar writes no outcome card yet', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, {
    x: 8 * SLOT_WIDTH_PX,
    y: PANE_HEIGHT_PX - HIGHER_PRICE,
  });
  const paint = paintedForecastOf(placed, resolvedSettingsOf(positionForecastPlugin));
  expect(paint.boxes).toHaveLength(2);
});

test('a forecast whose bar lies before the loaded history writes no outcome card', () => {
  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const paint = recordingCanvas();
  const target = { context: paint.context } as unknown as ChartDrawingPaintTarget;
  paintPositionForecast(target, {
    ...forecastContextOf(placed, resolvedSettingsOf(positionForecastPlugin)),
    anchors: [
      { timeMs: barTimeMsAt(-4), price: SOURCE_PRICE },
      { timeMs: barTimeMsAt(-1), price: HIGHER_PRICE },
    ],
  });
  expect(paint.boxes).toHaveLength(2);
});

test('a forecast card at the pane edge is held inside the pane', () => {
  const outcomeSize = { width: 60, height: 23 };
  const sizes: ForecastCardSizes = {
    source: { width: 120, height: 38 },
    forecast: { width: 140, height: 38 },
    outcome: outcomeSize,
  };
  const page = { width: PANE_WIDTH_PX, height: PANE_HEIGHT_PX };
  const topLeft = forecastCardBoxes({ source: { x: 0, y: 10 }, forecast: { x: 5, y: 4 } }, sizes, page);
  expect(topLeft.source.left).toBe(0);
  expect(topLeft.forecast.top).toBe(0);
  expect(topLeft.outcome?.top).toBe(0);

  const bottomRight = forecastCardBoxes(
    { source: { x: PANE_WIDTH_PX, y: 390 }, forecast: { x: 595, y: 396 } },
    sizes,
    page,
  );
  expect(bottomRight.source.left).toBe(PANE_WIDTH_PX - sizes.source.width);
  expect(bottomRight.forecast.left).toBe(PANE_WIDTH_PX - sizes.forecast.width);
  expect(bottomRight.forecast.top).toBe(PANE_HEIGHT_PX - sizes.forecast.height);
  expect(bottomRight.outcome?.top).toBe(PANE_HEIGHT_PX - outcomeSize.height);
});

test('a forecast with no stored settings paints its line and cards in the defaults its record declares', () => {
  const settings = resolvedSettingsOf(positionForecastPlugin);
  expect(readLineStyle(settings, 'line')).toEqual({ visible: true, color: FORECAST_COLOR, width: 2, style: 'solid' });
  expect(readFillStyle(settings, 'sourceColor').color).toBe(FORECAST_COLOR);
  expect(readFillStyle(settings, 'targetColor').color).toBe(FORECAST_COLOR);
  expect(readFillStyle(settings, 'successColor').color).toBe(SUCCESS_COLOR);
  expect(readFillStyle(settings, 'failureColor').color).toBe(FAILURE_COLOR);
  expect(settings['textColor']).toBe(DEFAULT_TEXT_COLOR);
  expect(settings['fontSize']).toBe(12);

  const placed = placeForecast(forecastHostOf(upBarsOf(155)), UP_SOURCE, UP_FORECAST);
  const paint = paintedForecastOf(placed, settings);
  expect(paint.paths[0]?.color).toBe(FORECAST_COLOR);
  expect(paint.paths[0]?.width).toBe(2);
  expect(paint.texts.every((text) => text.color === DEFAULT_TEXT_COLOR)).toBe(true);
});

test('dragging either handle moves only its own anchor of the forecast', () => {
  const host = forecastHostOf(upBarsOf(155));
  const placed = placeForecast(host, UP_SOURCE, UP_FORECAST);
  const handles = forecastHandles(forecastContextOf(placed, resolvedSettingsOf(positionForecastPlugin)));
  expect(handles.map((handle) => ({ id: handle.id, x: handle.x, y: handle.y }))).toEqual([
    { id: SOURCE_HANDLE_ID, x: UP_SOURCE.x, y: UP_SOURCE.y },
    { id: FORECAST_HANDLE_ID, x: UP_FORECAST.x, y: UP_FORECAST.y },
  ]);
  const movedTo = anchorFromPointer(host, 6 * SLOT_WIDTH_PX, PANE_HEIGHT_PX - 180, 'timePrice');
  if (movedTo === null) {
    throw new Error('The pointer names no forecast anchor to drag to.');
  }
  const forecastHandle = handleWithId(handles, FORECAST_HANDLE_ID);
  const movedForecast = forecastHandle.onDrag(placed.anchors, movedTo, host.barSeries);
  expect(movedForecast[0]).toEqual(placed.anchors[0]);
  expect(movedForecast[1]).toEqual(movedTo);

  const sourceHandle = handleWithId(handles, SOURCE_HANDLE_ID);
  const movedSource = sourceHandle.onDrag(placed.anchors, movedTo, host.barSeries);
  expect(movedSource[0]).toEqual(movedTo);
  expect(movedSource[1]).toEqual(placed.anchors[1]);
});

/** One handle of a selected forecast, failing loudly while the forecast offers no handle under the id. */
function handleWithId(handles: readonly GeometricHandle[], id: string): GeometricHandle {
  const handle = handles.find((candidate) => candidate.id === id);
  if (handle === undefined) {
    throw new Error(`The selected forecast offers no ${id} handle to drag.`);
  }
  return handle;
}
