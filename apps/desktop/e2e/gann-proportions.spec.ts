import { expect, test } from '@playwright/test';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import type { ChartDrawTarget, ChartTool, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import type { GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import type { PointDrawingTool } from '../src/features/tools/geometry/pointDrawingTool';
import { gannBoxPlugin } from '../src/features/tools/gann/gannBoxPlugin';
import { gannSnappedBarDistance, gannSnappedPriceDistance } from '../src/features/tools/gann/gannProportions';
import { gannSquarePlugin } from '../src/features/tools/gann/gannSquarePlugin';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * Gann's proportions: the bar and price series a Gann drawing grows its distances to, the anchors a Gann box
 * keeps while Shift is held, the price per bar a Gann square keeps then, and the tool's own placement,
 * preview and handle drags under Shift. Pure Node, no browser.
 */

/** Anchor A of a box placed on the preview host: bar slot 1 at price 300, which the pane puts at (20, 100). */
const BOX_PRESS_A: PanePoint = { x: 20, y: 100 };

/** Anchor B of a box pressed on the preview host: bar slot 2 at price 200, at (40, 200). */
const BOX_PRESS_B: PanePoint = { x: 40, y: 200 };

/** Where Shift puts anchor B of that box: bar slot 6 at price 187.5, at (120, 212.5). */
const SHIFTED_BOX_B: PanePoint = { x: 120, y: 212.5 };

/** The stored times of a box placed with Shift held: bar slots 1 and 6 of the preview host's bars. */
const SHIFTED_TIMES_MS = [1_080_000, 1_380_000];

/** The stored prices of that box: A's own 300 and the 112.5 the price distance grew to below it. */
const SHIFTED_PRICES = [300, 187.5];

/** The stored anchors of the same box placed without Shift: bar slots 1 and 2 at prices 300 and 200. */
const PRESSED_TIMES_MS = [1_080_000, 1_140_000];
const PRESSED_PRICES = [300, 200];

/** A sideways drag of box anchor A: bar slot 7 at anchor A's own price 300, on the pane at (140, 100). */
const SIDEWAYS_POINTER: PanePoint = { x: 140, y: 100 };

/** A drag pointer at bar slot 7 and price 100, on the pane at (140, 300). */
const LOW_POINTER: PanePoint = { x: 140, y: 300 };

/** The corner handle of the Shift-placed box at anchor A's time and anchor B's price, at (20, 212.5). */
const CORNER_TIME_A_PRICE_B: PanePoint = { x: 20, y: 212.5 };

/** The corner handle of the Shift-placed box at anchor B's time and anchor A's price, at (120, 100). */
const CORNER_TIME_B_PRICE_A: PanePoint = { x: 120, y: 100 };

/** A drag pointer at bar slot 7 and price 340, on the pane at (140, 60). */
const HIGH_POINTER: PanePoint = { x: 140, y: 60 };

/** The two presses that place a square: A at bar slot 1 and price 100, B at bar slot 3 and price 200. */
const SQUARE_PRESS_A: PanePoint = { x: 20, y: 300 };
const SQUARE_PRESS_B: PanePoint = { x: 60, y: 200 };

/** The handles of that square once placed: A still at (20, 300), B anchored at price 140, at (60, 260). */
const SQUARE_HANDLE_A: PanePoint = { x: 20, y: 300 };
const SQUARE_HANDLE_B: PanePoint = { x: 60, y: 260 };

/** The second press of a square whose two anchors share bar slot 1: price 200, at (20, 200). */
const SAME_BAR_PRESS_B: PanePoint = { x: 20, y: 200 };

/** A drag pointer at bar slot 2 and price 150, on the pane at (40, 250). */
const SAME_BAR_DRAG_POINTER: PanePoint = { x: 40, y: 250 };

/** Drag pointers above and below the other anchor: bar slot 7 at prices 350 and 20. */
const ABOVE_POINTER: PanePoint = { x: 140, y: 50 };
const BELOW_POINTER: PanePoint = { x: 140, y: 380 };

/** A press on the square's top edge, clear of its handles, and a drag moving it two bars and 20 price units. */
const SQUARE_EDGE_POINT: PanePoint = { x: 40, y: 260 };
const SQUARE_BODY_TARGET: PanePoint = { x: 80, y: 240 };

/** The device pixel ratios of the paint target's bitmap: one CSS pixel per bitmap pixel. */
const PAINT_BITMAP = { horizontalPixelRatio: 1, verticalPixelRatio: 1 };

/** How far a drawn point may sit from the point asked about, in pane CSS px: a stroke may be offset by one. */
const STROKE_SLACK_PX = 1;

test('a Gann bar distance grows to the whole-bar series value at least it, keeping its sign', () => {
  expect(gannSnappedBarDistance(1)).toBe(5);
  expect(gannSnappedBarDistance(5)).toBe(5);
  expect(gannSnappedBarDistance(6)).toBe(9);
  expect(gannSnappedBarDistance(10)).toBe(11);
  expect(gannSnappedBarDistance(19)).toBe(23);
  expect(gannSnappedBarDistance(46)).toBe(90);
  expect(gannSnappedBarDistance(-6)).toBe(-9);
  expect(gannSnappedBarDistance(0)).toBe(0);
});

test('a Gann price distance grows to the series value at least it, keeping its sign', () => {
  expect(gannSnappedPriceDistance(0.013)).toBeCloseTo(0.018, 12);
  expect(gannSnappedPriceDistance(0.018)).toBeCloseTo(0.018, 12);
  expect(gannSnappedPriceDistance(46)).toBeCloseTo(90, 12);
  expect(gannSnappedPriceDistance(4.5)).toBeCloseTo(4.5, 12);
  expect(gannSnappedPriceDistance(-100)).toBeCloseTo(-112.5, 12);
  expect(gannSnappedPriceDistance(0)).toBe(0);
});

test('a Gann box placed with Shift held keeps a bar distance and a price distance of the series', () => {
  const tool = new gannBoxPlugin.toolClass(shiftHeldHost());
  placeBox(tool);
  const points = storedPointsOf(tool);
  expect(points.map((point) => point.timeMs)).toEqual(SHIFTED_TIMES_MS);
  expect(points.map((point) => Number(point.price))).toEqual(SHIFTED_PRICES);
});

test('a Gann box placed without Shift stores the anchors the pointer names', () => {
  const tool = new gannBoxPlugin.toolClass(shiftLetGoHost());
  placeBox(tool);
  const points = storedPointsOf(tool);
  expect(points.map((point) => point.timeMs)).toEqual(PRESSED_TIMES_MS);
  expect(points.map((point) => Number(point.price))).toEqual(PRESSED_PRICES);
});

test('a Gann box preview paints the distances Shift keeps before the second press is released', () => {
  const tool = new gannBoxPlugin.toolClass(shiftHeldHost());
  pressAt(tool, BOX_PRESS_A);
  tool.pointerDown?.(BOX_PRESS_B.x, BOX_PRESS_B.y, 'startNewDrawing');
  const painted = paintedPointsOf(tool);
  expect(drewAt(painted, SHIFTED_BOX_B)).toBe(true);
  expect(drewAt(painted, BOX_PRESS_B)).toBe(false);
});

test('a Gann box anchor A dragged sideways under Shift leaves anchor B exactly as it was', () => {
  expect(boxAnchorsAfterDrag(BOX_PRESS_A, SIDEWAYS_POINTER)).toEqual([
    { timeMs: 1_680_000, price: 300 },
    { timeMs: 1_380_000, price: 187.5 },
  ]);
});

test('a Gann box anchor B dragged under Shift keeps its proportions to anchor A, which stays', () => {
  expect(boxAnchorsAfterDrag(SHIFTED_BOX_B, LOW_POINTER)).toEqual([
    { timeMs: 1_080_000, price: 300 },
    { timeMs: 1_620_000, price: 75 },
  ]);
});

test('a Gann box corner dragged under Shift moves that corner and leaves the opposite corner', () => {
  expect(boxAnchorsAfterDrag(CORNER_TIME_A_PRICE_B, LOW_POINTER)).toEqual([
    { timeMs: 1_680_000, price: 300 },
    { timeMs: 1_380_000, price: 75 },
  ]);
  expect(boxAnchorsAfterDrag(CORNER_TIME_B_PRICE_A, HIGH_POINTER)).toEqual([
    { timeMs: 1_080_000, price: 367.5 },
    { timeMs: 1_620_000, price: 187.5 },
  ]);
});

test('a Gann square anchor A dragged above and below anchor B keeps the price per bar', () => {
  expect(squareAnchorsAfterDrag(SQUARE_HANDLE_A, ABOVE_POINTER)).toEqual([
    { timeMs: 1_440_000, price: 220 },
    { timeMs: 1_200_000, price: 140 },
  ]);
  expect(squareAnchorsAfterDrag(SQUARE_HANDLE_A, BELOW_POINTER)).toEqual([
    { timeMs: 1_440_000, price: 60 },
    { timeMs: 1_200_000, price: 140 },
  ]);
});

test('a Gann square anchor B dragged above and below anchor A keeps the price per bar', () => {
  expect(squareAnchorsAfterDrag(SQUARE_HANDLE_B, ABOVE_POINTER)).toEqual([
    { timeMs: 1_080_000, price: 100 },
    { timeMs: 1_440_000, price: 220 },
  ]);
  expect(squareAnchorsAfterDrag(SQUARE_HANDLE_B, BELOW_POINTER)).toEqual([
    { timeMs: 1_080_000, price: 100 },
    { timeMs: 1_440_000, price: -20 },
  ]);
});

test('a Gann square drag that began on one bar keeps the pointer’s own anchor under Shift', () => {
  const tool = selectedSquareOn(shiftHeldHost(), SAME_BAR_PRESS_B);
  dragHandle(tool, SAME_BAR_PRESS_B, SAME_BAR_DRAG_POINTER);
  expect(storedAnchorsOf(tool)).toEqual([
    { timeMs: 1_080_000, price: 100 },
    { timeMs: 1_140_000, price: 150 },
  ]);
});

test('a Gann square body dragged under Shift moves both anchors alike', () => {
  const tool = selectedSquareOn(shiftHeldHost());
  dragHandle(tool, SQUARE_EDGE_POINT, SQUARE_BODY_TARGET);
  expect(storedAnchorsOf(tool)).toEqual([
    { timeMs: 1_200_000, price: 120 },
    { timeMs: 1_320_000, price: 160 },
  ]);
});

test('a Gann box handle dragged without Shift stores the pointer’s own anchor', () => {
  const tool = selectedBoxOn(shiftLetGoHost());
  dragHandle(tool, BOX_PRESS_A, SIDEWAYS_POINTER);
  expect(storedAnchorsOf(tool)).toEqual([
    { timeMs: 1_440_000, price: 300 },
    { timeMs: 1_140_000, price: 200 },
  ]);
});

/** The preview host while Shift is held, which the chart routing reports to the tool set. */
function shiftHeldHost(): ChartToolHost {
  return { ...createPreviewToolHost(), isShiftHeld: () => true };
}

/** The preview host with Shift let go: the gesture keeps the anchors the pointer names. */
function shiftLetGoHost(): ChartToolHost {
  return { ...createPreviewToolHost(), isShiftHeld: () => false };
}

/** Places one Gann box by its two presses. */
function placeBox(tool: ChartTool): void {
  pressAt(tool, BOX_PRESS_A);
  pressAt(tool, BOX_PRESS_B);
}

/** One press of a tool that places a drawing, released where it was pressed. */
function pressAt(tool: ChartTool, at: PanePoint): void {
  tool.pointerDown?.(at.x, at.y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** One Gann box placed on `host` and selected, so its handles take presses. */
function selectedBoxOn(host: ChartToolHost): PointDrawingTool {
  const tool = new gannBoxPlugin.toolClass(host) as PointDrawingTool;
  placeBox(tool);
  tool.drawings.select(soleDrawingId(tool));
  return tool;
}

/** The stored anchors of a fresh Shift-held box whose handle at `handle` is dragged to `pointer`. */
function boxAnchorsAfterDrag(handle: PanePoint, pointer: PanePoint): GeometricAnchor[] {
  const tool = selectedBoxOn(shiftHeldHost());
  dragHandle(tool, handle, pointer);
  return storedAnchorsOf(tool);
}

/** One Gann square placed on `host` by its two presses and selected, so its handles take presses. */
function selectedSquareOn(host: ChartToolHost, secondPress: PanePoint = SQUARE_PRESS_B): PointDrawingTool {
  const tool = new gannSquarePlugin.toolClass(host) as PointDrawingTool;
  pressAt(tool, SQUARE_PRESS_A);
  pressAt(tool, secondPress);
  tool.drawings.select(soleDrawingId(tool));
  return tool;
}

/** The stored anchors of a fresh Shift-held square whose handle at `handle` is dragged to `pointer`. */
function squareAnchorsAfterDrag(handle: PanePoint, pointer: PanePoint): GeometricAnchor[] {
  const tool = selectedSquareOn(shiftHeldHost());
  dragHandle(tool, handle, pointer);
  return storedAnchorsOf(tool);
}

/** Presses a handle of the selected drawing at `from`, moves the pointer to `to` and releases it there. */
function dragHandle(tool: ChartTool, from: PanePoint, to: PanePoint): void {
  tool.pointerDown?.(from.x, from.y, 'editExistingDrawing');
  tool.pointerMove?.(to.x, to.y);
  tool.pointerUp?.('released');
}

/** The id the one drawing a tool holds is stored under. */
function soleDrawingId(tool: ChartTool): string {
  const drawingIds = tool.drawings?.drawingIds() ?? [];
  if (drawingIds.length !== 1) {
    throw new Error(`the presses placed ${drawingIds.length} drawings instead of one`);
  }
  return drawingIds[0];
}

/** The anchors of the one drawing a tool placed, as its stored record holds them. */
function storedPointsOf(tool: ChartTool): readonly ChartDrawingPoint[] {
  const record = tool.drawings?.exportRecords()[0];
  if (record === undefined) {
    throw new Error('the tool placed no drawing');
  }
  return record.points;
}

/** The stored anchors of the one drawing a tool placed: both times and both prices in anchor order. */
function storedAnchorsOf(tool: ChartTool): GeometricAnchor[] {
  return storedPointsOf(tool).map((point) => ({ timeMs: point.timeMs, price: Number(point.price) }));
}

/** The pane points the half-placed drawing of a tool paints at, its preview included. */
function paintedPointsOf(tool: ChartTool): readonly PanePoint[] {
  const points: PanePoint[] = [];
  const context = recordingContextOf(points);
  const paintTarget = {
    context,
    layer: { depth: 'belowTradingOverlays', surface: 'pane' },
    bitmap: {
      ...PAINT_BITMAP,
      withContext: (paint: (target: CanvasRenderingContext2D) => void) => paint(context),
    },
  };
  tool.draw?.(paintTarget as unknown as ChartDrawTarget);
  return points;
}

/** Whether a paint drew at a point, within the pixel a stroke may be offset by. */
function drewAt(points: readonly PanePoint[], at: PanePoint): boolean {
  return points.some(
    (point) => Math.abs(point.x - at.x) <= STROKE_SLACK_PX && Math.abs(point.y - at.y) <= STROKE_SLACK_PX,
  );
}

/** A canvas context that records the points a paint draws at, absorbing whatever else it asks the canvas. */
function recordingContextOf(points: PanePoint[]): CanvasRenderingContext2D {
  const draw: Record<string, (...args: number[]) => void> = {
    moveTo: (x, y) => {
      points.push({ x, y });
    },
    lineTo: (x, y) => {
      points.push({ x, y });
    },
    rect: (x, y, width, height) => {
      points.push({ x, y }, { x: x + width, y: y + height });
    },
  };
  const absorb = absorbingCanvasPart();
  return new Proxy(
    {},
    {
      get: (_canvas, property) => (typeof property === 'string' ? draw[property] : undefined) ?? absorb,
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
}

/** A canvas stand-in that answers every call and property read with itself, so no paint is refused. */
function absorbingCanvasPart(): unknown {
  const absorb: unknown = new Proxy(() => absorb, {
    get: () => absorb,
    set: () => true,
    apply: () => absorb,
  });
  return absorb;
}
