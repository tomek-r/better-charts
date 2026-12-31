import { expect, test, type Locator, type Page } from '@playwright/test';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import { PRICE_PANE, type DrawingPaneId } from '../src/features/chart/engine/drawings/drawingPaneStore';
import type { ChartBitmapSpace, ChartDrawTarget, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { MeasureTool } from '../src/features/tools/measure/measureTool';
import type { QuoteSnapshot } from '../src/shared/bridge/types';
import { palette } from '../src/shared/theme/palette';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { canvasPaints, clearCanvasPaints, recordCanvasText, type CanvasPaint } from './helpers/canvasText';
import { CHART_HOST_SELECTOR } from './helpers/chartHost';
import type { AnchorClick } from './helpers/drawingToolsPage';
import { chartDrawings, savedDrawings } from './helpers/drawingToolbarPage';
import { fakePane, newPaneCalls, type FakePane, type PaneCalls } from './helpers/fakePane';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { anchorPoint, dragBetween, openDeskOnChart, railButton, type PagePoint } from './helpers/railModeSwitchPage';
import { readyWithTradingLines, sentOrderCommands, tradingLineGeometry } from './helpers/tradingLinesDesk';

/**
 * The Measure tool: its two-click and dragged placements on a fake host, the colour and rows it paints, the
 * events that drop a fixed measurement, and the rail button and Shift drag that place one on the page.
 */

/** The pane an indicator owns, named by the instance the measure cases attach. */
const INDICATOR_PANE_ID = 'pane-indicator';

/** The digits an indicator's own pane reads its prices with. */
const INDICATOR_DIGITS = 2;

/** The preview timeframe and bar length the fake host's geometry is laid out for. */
const PREVIEW_TIMEFRAME = 'M1';
const PREVIEW_INTERVAL_SECONDS = 60;

/** The quote the tool cases read their price digits from: a four-decimal quote. */
const PREVIEW_QUOTE: QuoteSnapshot = {
  symbol: 'DEMO.TEST',
  timeMs: 0,
  bid: '1.0800',
  ask: '1.0801',
  last: '1.0800',
  volume: 0,
  volumeReal: '0',
  flags: 0,
};

/** The price and volume each preview bar carries, so the price, span and volume rows have values. */
const PREVIEW_OPEN_PRICE = 100;
const PREVIEW_BAR_RANGE = 1;
const PREVIEW_VOLUME = 100;

/** The device-pixel ratio the fake bitmap reports, matching an unscaled canvas. */
const PREVIEW_PIXEL_RATIO = 1;

/** A corner low in the preview pane: bar slot 1 at price 100. */
const LOWER_CORNER: PanePoint = { x: 20, y: 300 };

/** A corner high and later: bar slot 3 at price 300. */
const HIGHER_CORNER: PanePoint = { x: 60, y: 100 };

/** The later corner at the first corner's price: an area still spans the bars between the presses. */
const EQUAL_PRICE_CORNER: PanePoint = { x: 60, y: 300 };

/** A corner between two bars, low in the pane: halfway from slot 1 to its nearest slot, slot 2. */
const BETWEEN_BAR_CORNER: PanePoint = { x: 30, y: 300 };

/** The corner on the slot the between-bar press rounds to: slot 2 at the same price. */
const NEAREST_SLOT_CORNER: PanePoint = { x: 40, y: 300 };

/** The timeframe a bar change steps to, so a measurement taken on the first one is dropped. */
const NEXT_TIMEFRAME = 'M5';

/** One colour case: the corners a measurement spans and the colour its second price takes. */
interface MeasureColorCase {
  readonly name: string;
  readonly first: PanePoint;
  readonly second: PanePoint;
  readonly color: string;
  readonly otherColor: string;
}

/** Measurements at or above their first price read in selection blue, below it in sell red. */
const MEASURE_COLOR_CASES: readonly MeasureColorCase[] = [
  {
    name: 'a measurement whose second price equals its first paints selection',
    first: LOWER_CORNER,
    second: EQUAL_PRICE_CORNER,
    color: palette.selection,
    otherColor: palette.sell,
  },
  {
    name: 'a measurement whose second price is higher paints selection',
    first: LOWER_CORNER,
    second: HIGHER_CORNER,
    color: palette.selection,
    otherColor: palette.sell,
  },
  {
    name: 'a measurement whose second price is lower paints sell',
    first: HIGHER_CORNER,
    second: LOWER_CORNER,
    color: palette.sell,
    otherColor: palette.selection,
  },
];

/** What one paint pass reached for on the fake pane, with the colours its fills and strokes ran in. */
interface RecordedPaint {
  readonly calls: PaneCalls;
  readonly fills: readonly string[];
  readonly strokes: readonly string[];
}

/** A fake host for the tool cases, with a quote, weighted bars and a count of pointer returns. */
interface MeasureHost {
  readonly host: ChartToolHost;
  pointerReturns(): number;
  setTimeframe(timeframe: string): void;
}

/** One way a fixed measurement is dropped: the call the tool hears and the host state it may read. */
interface MeasureDropCase {
  readonly name: string;
  readonly drop: (tool: MeasureTool, env: MeasureHost) => void;
}

/** Every event that takes a fixed measurement away. */
const MEASURE_DROP_CASES: readonly MeasureDropCase[] = [
  { name: 'pressStarting', drop: (tool) => tool.pressStarting() },
  { name: 'cancelGesture', drop: (tool) => tool.cancelGesture() },
  { name: 'reset', drop: (tool) => tool.reset() },
  {
    name: 'another timeframe',
    drop: (tool, env) => {
      env.setTimeframe(NEXT_TIMEFRAME);
      tool.barsChanged();
    },
  },
];

/** The fake host one tool case drives: the preview geometry, bars the volume row can read and a quote. */
function createMeasureHost(paneId: DrawingPaneId): MeasureHost {
  const base = createPreviewToolHost();
  const bars: RenderBar[] = base.barSeries.bars.map((bar) => ({
    time: bar.time,
    open: PREVIEW_OPEN_PRICE,
    high: PREVIEW_OPEN_PRICE + PREVIEW_BAR_RANGE,
    low: PREVIEW_OPEN_PRICE - PREVIEW_BAR_RANGE,
    close: PREVIEW_OPEN_PRICE,
    volume: PREVIEW_VOLUME,
  }));
  const barSeries = {
    bars,
    timeframe: PREVIEW_TIMEFRAME,
    intervalSeconds: PREVIEW_INTERVAL_SECONDS,
    lastBar: () => bars[bars.length - 1],
  };
  let returns = 0;
  const panes =
    paneId === PRICE_PANE
      ? {}
      : {
          panes: {
            paneOf: (): DrawingPaneId => paneId,
            gesturePane: (): DrawingPaneId => paneId,
            ownDigits: () => INDICATOR_DIGITS,
          },
        };
  const host: ChartToolHost = {
    ...base,
    barSeries,
    currentMarket: { ...base.currentMarket, quote: () => PREVIEW_QUOTE },
    returnToPointer: () => {
      returns += 1;
    },
    ...panes,
  };
  return {
    host,
    pointerReturns: () => returns,
    setTimeframe: (timeframe) => {
      barSeries.timeframe = timeframe;
    },
  };
}

/** A fake pane whose fills and strokes also log the colour in force when each runs. */
function recordingContext(calls: PaneCalls, fills: string[], strokes: string[]): CanvasRenderingContext2D {
  const pane = fakePane(calls);
  const colorLog = {
    get(target: FakePane, property: string | symbol): unknown {
      if (property === 'fill') {
        return () => {
          fills.push(String(target.fillStyle));
          target.fill();
        };
      }
      if (property === 'stroke') {
        return () => {
          strokes.push(String(target.strokeStyle));
          target.stroke();
        };
      }
      return Reflect.get(target, property) as unknown;
    },
  };
  return new Proxy(pane, colorLog);
}

/** What the tool paints on one plot pass over `paneId`. */
function drawTargetOf(host: ChartToolHost, context: CanvasRenderingContext2D, paneId: DrawingPaneId): ChartDrawTarget {
  const viewport = host.geometry.viewport();
  const bitmap: ChartBitmapSpace = {
    horizontalPixelRatio: PREVIEW_PIXEL_RATIO,
    verticalPixelRatio: PREVIEW_PIXEL_RATIO,
    width: viewport.chartRect.width,
    height: viewport.chartRect.height,
    withContext: (paint) => paint(context),
  };
  const target: ChartDrawTarget = {
    context,
    viewport,
    layer: { surface: 'pane', depth: 'aboveTradingOverlays' },
    bitmap,
  };
  return paneId === PRICE_PANE ? target : { ...target, paneId };
}

/** One corner placed with a press and released, the click that waits for or closes a measurement. */
function clickCorner(tool: MeasureTool, corner: PanePoint): void {
  tool.pointerDown(corner.x, corner.y, 'startNewDrawing');
  tool.pointerUp('released');
}

/** Two clicks place a measurement between the two corners. */
function placeMeasurement(tool: MeasureTool, first: PanePoint, second: PanePoint): void {
  for (const corner of [first, second]) {
    clickCorner(tool, corner);
  }
}

/** Paints one measurement on its pane and answers what the pass reached for. */
function paintOf(env: MeasureHost, tool: MeasureTool, paneId: DrawingPaneId): RecordedPaint {
  const calls = newPaneCalls();
  const fills: string[] = [];
  const strokes: string[] = [];
  const context = recordingContext(calls, fills, strokes);
  tool.draw(drawTargetOf(env.host, context, paneId));
  return { calls, fills, strokes };
}

/** Places a measurement with two clicks and paints it once on its pane. */
function paintMeasurement(env: MeasureHost, first: PanePoint, second: PanePoint, paneId: DrawingPaneId): RecordedPaint {
  const tool = new MeasureTool(env.host);
  placeMeasurement(tool, first, second);
  return paintOf(env, tool, paneId);
}

/** Every colour a measurement paints its fills and strokes in. */
function paintedColorsOf(env: MeasureHost, first: PanePoint, second: PanePoint): readonly string[] {
  const paint = paintMeasurement(env, first, second, PRICE_PANE);
  return [...paint.fills, ...paint.strokes];
}

/** Every row the measurement card writes on the pane. */
function paintedRowsOf(env: MeasureHost, paneId: DrawingPaneId): readonly string[] {
  return paintMeasurement(env, LOWER_CORNER, HIGHER_CORNER, paneId).calls.fillText;
}

/** How often a fixed measurement asks its host to return to the pointer: once, as it closes. */
const POINTER_RETURNS_WHEN_FIXED = 1;

/** A measure host on one pane together with the tool a case drives over it. */
interface MeasureSetup {
  readonly env: MeasureHost;
  readonly tool: MeasureTool;
}

/** A fresh measure host on one pane with the tool a case drives over it. */
function measureToolOn(paneId: DrawingPaneId): MeasureSetup {
  const env = createMeasureHost(paneId);
  return { env, tool: new MeasureTool(env.host) };
}

/** Asserts a tool holds a fixed measurement and asked its host for the pointer once. */
function expectFixedMeasurement(env: MeasureHost, tool: MeasureTool): void {
  expect(tool.hasGesture()).toBe(false);
  expect(tool.holdsResult()).toBe(true);
  expect(env.pointerReturns()).toBe(POINTER_RETURNS_WHEN_FIXED);
}

test('two clicks fix a measurement and return to the pointer', () => {
  const { env, tool } = measureToolOn(PRICE_PANE);
  clickCorner(tool, LOWER_CORNER);
  expect(tool.hasGesture()).toBe(true);
  expect(tool.holdsResult()).toBe(false);
  clickCorner(tool, HIGHER_CORNER);
  expectFixedMeasurement(env, tool);
});

test('one drag fixes a measurement and returns to the pointer', () => {
  const { env, tool } = measureToolOn(PRICE_PANE);
  expect(tool.pointerDown(LOWER_CORNER.x, LOWER_CORNER.y, 'startNewDrawing')).toBe(true);
  expect(tool.hasGesture()).toBe(true);
  expect(tool.pointerMove(HIGHER_CORNER.x, HIGHER_CORNER.y)).toBe(true);
  expect(tool.pointerUp('released')).toBe(true);
  expectFixedMeasurement(env, tool);
});

for (const { name, first, second, color, otherColor } of MEASURE_COLOR_CASES) {
  test(name, () => {
    const colors = paintedColorsOf(createMeasureHost(PRICE_PANE), first, second);
    expect(colors).toContain(color);
    expect(colors).not.toContain(otherColor);
  });
}

test('a measurement lists every row on the price pane and leaves ticks and volume off an indicator pane', () => {
  const priceRows = paintedRowsOf(createMeasureHost(PRICE_PANE), PRICE_PANE).join('\n');
  expect(priceRows).toContain('%');
  expect(priceRows).toContain('ticks');
  expect(priceRows).toContain('bars');
  expect(priceRows).toContain('Vol ');

  const indicatorRows = paintedRowsOf(createMeasureHost(INDICATOR_PANE_ID), INDICATOR_PANE_ID).join('\n');
  expect(indicatorRows).toContain('%');
  expect(indicatorRows).toContain('bars');
  expect(indicatorRows).not.toContain('ticks');
  expect(indicatorRows).not.toContain('Vol ');
});

test('a corner pressed between two bars measures the nearest whole bar', () => {
  const env = createMeasureHost(PRICE_PANE);
  const betweenBarRows = paintMeasurement(env, BETWEEN_BAR_CORNER, HIGHER_CORNER, PRICE_PANE).calls.fillText;
  const nearestSlotRows = paintMeasurement(env, NEAREST_SLOT_CORNER, HIGHER_CORNER, PRICE_PANE).calls.fillText;
  // Half a bar before slot 2 reads as slot 2 itself, so the card's span is a whole number of bar lengths.
  expect(betweenBarRows).toEqual(nearestSlotRows);
  expect(nearestSlotRows.join('\n')).toContain('bars');
});

for (const { name, drop } of MEASURE_DROP_CASES) {
  test(`${name} drops a fixed measurement`, () => {
    const env = createMeasureHost(PRICE_PANE);
    const tool = new MeasureTool(env.host);
    placeMeasurement(tool, LOWER_CORNER, HIGHER_CORNER);
    expect(tool.holdsResult()).toBe(true);
    drop(tool, env);
    expect(tool.holdsResult()).toBe(false);
  });
}

test('deactivate keeps a fixed measurement painted', () => {
  const env = createMeasureHost(PRICE_PANE);
  const tool = new MeasureTool(env.host);
  placeMeasurement(tool, LOWER_CORNER, HIGHER_CORNER);
  tool.deactivate();
  expect(tool.hasGesture()).toBe(false);
  expect(tool.holdsResult()).toBe(true);
  expect(paintOf(env, tool, PRICE_PANE).calls.fillText.join('\n')).toContain('ticks');
});

/** The rail's labels the page cases press. */
const POINTER_TOOLS_LABEL = 'Pointer tools';
const STAY_IN_DRAWING_LABEL = 'Stay in drawing mode';
const MEASURE_LABEL = 'Measure';

/** The corners a page measurement spans: an early bar slot low in the pane, a later one high. */
const MEASURE_FROM: AnchorClick = [2, 0.7];
const MEASURE_TO: AnchorClick = [6, 0.3];

/** An empty pane point the next press lands on after a fixed measurement, which clears it. */
const CLEARING_CLICK: AnchorClick = [1, 0.5];

/** How far along the chart host from its left edge a pending order line is grabbed, right of the middle. */
const ORDER_LINE_X_SHARE = 0.65;

/** How far down a pending order line is dragged, clear of the level it started on. */
const ORDER_LINE_DRAG_PX = 24;

/** How far the pending order line must move for the drag to count as moving its level. */
const ORDER_LINE_MOVED_MIN_PX = 2;

/** A row only a measurement card writes, which no axis label or trading overlay carries. */
const MEASURE_CARD_TEXT = /\b(?:Vol|ticks)\b/;

/** One pending order line's page y, as the staged widget's trading geometry reports it. */
interface TradingOrderLine {
  readonly y: number;
}

/** The staged widget's trading geometry narrowed to the pending order lines it paints. */
interface TradingOrderLines {
  readonly orderLines: readonly TradingOrderLine[];
}

/** The rail button carrying one label. */
function railControl(page: Page, label: string): Locator {
  return railButton(page, label);
}

/** The rail's Measure button. */
function measureButton(page: Page): Locator {
  return railControl(page, MEASURE_LABEL);
}

/** The rail's Pointer tools head, which reads active while the pointer owns the chart. */
function pointerControl(page: Page): Locator {
  return railControl(page, POINTER_TOOLS_LABEL);
}

/** The rail's Stay in drawing mode switch. */
function stayDrawingControl(page: Page): Locator {
  return railControl(page, STAY_IN_DRAWING_LABEL);
}

/** Opens the desk with canvas text observed, so a case can tell a painted measurement from none. */
async function openDeskRecordingCanvas(page: Page): Promise<void> {
  await recordCanvasText(page);
  await openDeskOnChart(page);
}

/** Asserts a measurement added no drawing to the chart and none was saved. */
async function expectNoDrawing(page: Page): Promise<void> {
  await waitTwoAnimationFrames(page);
  expect(await chartDrawings(page)).toEqual([]);
  expect(await savedDrawings(page)).toEqual([]);
}

/** Clicks every corner of a measurement in order, as separate presses. */
async function clickCorners(page: Page, corners: readonly PagePoint[]): Promise<void> {
  for (const corner of corners) {
    await page.mouse.click(corner.x, corner.y);
  }
}

/** Picks Measure from the rail and places a measurement between the two page corners. */
async function measureWithClicks(page: Page): Promise<void> {
  await measureButton(page).click();
  await expect(measureButton(page)).toHaveClass(/active/);
  const corners = [await anchorPoint(page, MEASURE_FROM), await anchorPoint(page, MEASURE_TO)];
  await clickCorners(page, corners);
}

/** Asserts the chart returned to the pointer after a measurement was fixed. */
async function expectPointerAfterMeasure(page: Page): Promise<void> {
  await expect(pointerControl(page)).toHaveClass(/active/);
  await expect(measureButton(page)).not.toHaveClass(/active/);
}

/** All the text the page's canvases have painted, one paint per line. */
function joinedCanvasText(paints: readonly CanvasPaint[]): string {
  return paints.map((paint) => paint.text).join('\n');
}

/** Waits until a measurement card has painted on the page's canvases. */
async function expectMeasurePainted(page: Page): Promise<void> {
  await expect.poll(async () => MEASURE_CARD_TEXT.test(joinedCanvasText(await canvasPaints(page)))).toBe(true);
}

/** Repaints the chart by moving the pointer off it, and asserts the fresh paints carry no measurement card. */
async function expectRepaintedWithoutMeasure(page: Page): Promise<void> {
  // The pointer's way to the clearing press may still paint the card, so only paints from here on count.
  await waitTwoAnimationFrames(page);
  await clearCanvasPaints(page);
  await movePointerOffChart(page);
  await expect.poll(async () => (await canvasPaints(page)).length).toBeGreaterThan(0);
  await waitTwoAnimationFrames(page);
  expect(MEASURE_CARD_TEXT.test(joinedCanvasText(await canvasPaints(page)))).toBe(false);
}

/** Places a measurement from the rail, asserts it fixed and painted, and clears the paint log for what follows. */
async function measureAndClearPaints(page: Page): Promise<void> {
  await measureWithClicks(page);
  await expectPointerAfterMeasure(page);
  await expectMeasurePainted(page);
  await clearCanvasPaints(page);
}

/** Moves the pointer to the window's top-left corner, off the chart. */
async function movePointerOffChart(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
}

/** The pending order lines the staged widget paints on the chart. */
async function pendingOrderLines(page: Page): Promise<readonly TradingOrderLine[]> {
  const geometry = (await tradingLineGeometry(page)) as unknown as TradingOrderLines;
  return geometry.orderLines;
}

/** The page y of the one pending order line under test. */
async function pendingOrderLineY(page: Page): Promise<number> {
  const [line] = await pendingOrderLines(page);
  if (line === undefined) {
    throw new Error('The chart paints no pending order line.');
  }
  return line.y;
}

/** The page point where a press takes hold of the pending order line, right of the pane's middle. */
async function pendingOrderLinePoint(page: Page): Promise<PagePoint> {
  const box = await page.locator(CHART_HOST_SELECTOR).boundingBox();
  if (box === null) {
    throw new Error('The chart host has no layout box.');
  }
  return { x: box.x + box.width * ORDER_LINE_X_SHARE, y: await pendingOrderLineY(page) };
}

test.describe('measure tool on the page', () => {
  test('the Measure button frames a measurement with two clicks and returns to the pointer', async ({ page }) => {
    await openDeskRecordingCanvas(page);
    await measureWithClicks(page);
    await expectPointerAfterMeasure(page);
    await expectMeasurePainted(page);
    await expectNoDrawing(page);
  });

  test('the stay-in-drawing switch leaves a two-click measurement returning to the pointer', async ({ page }) => {
    await openDeskRecordingCanvas(page);
    const stay = stayDrawingControl(page);
    await stay.click();
    await expect(stay).toHaveAttribute('aria-pressed', 'true');
    await measureWithClicks(page);
    await expectPointerAfterMeasure(page);
    await expectMeasurePainted(page);
    await expect(stay).toHaveAttribute('aria-pressed', 'true');
  });

  test('the next click and Escape each clear a fixed measurement', async ({ page }) => {
    await openDeskRecordingCanvas(page);
    await measureAndClearPaints(page);
    const clearing = await anchorPoint(page, CLEARING_CLICK);
    await page.mouse.click(clearing.x, clearing.y);
    await expectRepaintedWithoutMeasure(page);

    await measureAndClearPaints(page);
    await page.keyboard.press('Escape');
    await expectRepaintedWithoutMeasure(page);
  });

  test('a fixed measurement stays painted after the pointer leaves the chart', async ({ page }) => {
    await openDeskRecordingCanvas(page);
    await measureAndClearPaints(page);
    await movePointerOffChart(page);
    await expectMeasurePainted(page);
  });

  test('a Shift drag on the empty chart starts a measurement and returns to the pointer', async ({ page }) => {
    await openDeskRecordingCanvas(page);
    const from = await anchorPoint(page, MEASURE_FROM);
    const to = await anchorPoint(page, MEASURE_TO);
    await page.keyboard.down('Shift');
    await dragBetween(page, from, to);
    await page.keyboard.up('Shift');
    await expectPointerAfterMeasure(page);
    await expectMeasurePainted(page);
    await expectNoDrawing(page);
  });

  test('a Shift drag on a pending order line moves its level and measures nothing', async ({ page }) => {
    await recordCanvasText(page);
    await readyWithTradingLines(page);
    await expect.poll(async () => (await pendingOrderLines(page)).length).toBe(1);
    const before = await pendingOrderLineY(page);
    const start = await pendingOrderLinePoint(page);
    const end = { x: start.x, y: start.y + ORDER_LINE_DRAG_PX };
    await clearCanvasPaints(page);
    await page.keyboard.down('Shift');
    await dragBetween(page, start, end);
    await page.keyboard.up('Shift');
    await expect.poll(() => sentOrderCommands(page)).toEqual(['modify_order']);
    await expect
      .poll(async () => Math.abs((await pendingOrderLineY(page)) - before))
      .toBeGreaterThan(ORDER_LINE_MOVED_MIN_PX);
    await expectPointerAfterMeasure(page);
    await expectRepaintedWithoutMeasure(page);
  });
});
