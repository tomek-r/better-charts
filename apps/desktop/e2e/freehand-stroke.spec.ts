import { expect, test } from '@playwright/test';
import type { ChartDrawingRules } from '../src/features/chart/engine/drawings/toolDrawings';
import type { ChartTool, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { smoothStrokePoints } from '../src/features/tools/brushes/strokeSmoothing';
import type { GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import { FreehandStroke, FREEHAND_POINT_BOUND, FREEHAND_REACH_PX } from '../src/features/tools/geometry/freehandStroke';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { pointDrawingToolOf, type GeometricToolSpec } from '../src/features/tools/geometry/pointDrawingTool';
import { multiPointPoints } from '../src/features/tools/shapes/multiPointShape';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { drawingsOn, pressAt, recordPoints, type PaneSpot } from './helpers/multiPointPlacement';

/**
 * The freehand gesture the Brush and the Highlighter draw with: the anchors one stroke collects, the reach a
 * move must meet to add one, the bound of a record the stroke is thinned at, and the smoothing the painted
 * polyline comes from. Pure Node, no browser: the stroke and the smoothing are read straight, and the gesture
 * is driven through a tool built from a freehand spec on the host that maps a pane point to a time and a price.
 */

/** The host a freehand tool reports to, with the drawings placed and the picks it gave back counted. */
interface RecordedHost {
  readonly host: ChartToolHost;
  readonly placedIds: string[];
  toolReturns(): number;
}

/** The rules of the tool under test: the points a multi-point record holds, and no inputs or styles of its own. */
const FREEHAND_RULES: ChartDrawingRules = {
  inputs: [],
  styles: [],
  points: multiPointPoints(),
};

/** The spec of the tool under test: one freehand stroke per gesture, painting nothing these cases read. */
const FREEHAND_TOOL_SPEC: GeometricToolSpec = {
  toolId: 'freehandStroke',
  pointCount: 1,
  anchorKind: 'timePrice',
  rules: FREEHAND_RULES,
  freehandPlacement: () => new FreehandStroke(),
  paint: () => undefined,
  hitTest: () => false,
};

/** One stroke as the pointer draws it: the spot pressed, each spot moved across, and the release that ends it. */
const THREE_SPOT_STROKE: readonly PaneSpot[] = [
  [20, 100],
  [40, 100],
  [60, 100],
];

/** A move one pixel to the right of the stroke's first spot: inside the reach, so it adds no anchor. */
const ONE_PIXEL_PAST_FIRST: PaneSpot = [21, 100];

/** The price a magnet offers at every bar, which no spot of the stroke above lies on. */
const SNAPPED_PRICE = 250;

/** How far a move must stand after one thinning of the stroke: twice the reach it needed before. */
const THINNED_REACH_PX = 2 * FREEHAND_REACH_PX;

/** The pane width of one bar slot on the preview host, in CSS px. */
const PREVIEW_SLOT_PX = 20;

/** The slots the scrolled preview host stands past its history: its oldest bar sits this far into the pane. */
const SLOTS_BEFORE_HISTORY = 5;

/** A press two whole slots before the oldest loaded bar, from a pane whose every spot lies inside it. */
const PRESS_LEFT_OF_HISTORY: PaneSpot = [60, 100];

/** A stroke over the slots before the oldest bar and onto the first slot after it. */
const STROKE_LEFT_OF_HISTORY: readonly PaneSpot[] = [[40, 100], PRESS_LEFT_OF_HISTORY, [80, 100], [120, 100]];

/** The instants those four anchors name on the four M1 bars the preview host holds from 1020 s. */
const TIMES_LEFT_OF_HISTORY = [840_000, 900_000, 960_000, 1_080_000];

/** The same tool with no freehand collector, so every press places one anchor of its own. */
const PRESS_ONLY_TOOL_SPEC: GeometricToolSpec = { ...FREEHAND_TOOL_SPEC, freehandPlacement: undefined };

/** The preview host, recording the two reports a stroke makes to the app. */
function recordingHost(): RecordedHost {
  const placedIds: string[] = [];
  let toolReturns = 0;
  const host = {
    ...createPreviewToolHost(),
    drawingPlaced: (drawingId: string) => {
      placedIds.push(drawingId);
    },
    returnToDefaultTool: () => {
      toolReturns += 1;
    },
  };
  return { host, placedIds, toolReturns: () => toolReturns };
}

/** The freehand tool under test, built on the preview host. */
function freehandTool(): ChartTool {
  return new (pointDrawingToolOf(FREEHAND_TOOL_SPEC))(createPreviewToolHost());
}

/**
 * The preview host scrolled past its history, so the oldest loaded bar stands SLOTS_BEFORE_HISTORY slots in from
 * the pane's left edge and a press inside the pane can name the slots before that bar.
 */
function previewHostScrolledPastHistory(): ChartToolHost {
  const base = createPreviewToolHost();
  return {
    ...base,
    geometry: { ...base.geometry, fractionalSlotAt: (x: number) => x / PREVIEW_SLOT_PX - SLOTS_BEFORE_HISTORY },
  };
}

/** One freehand gesture: the press on the first spot, a move across each of the rest and the release. */
function drawStroke(tool: ChartTool, spots: readonly PaneSpot[]): void {
  tool.pointerDown?.(spots[0][0], spots[0][1], 'startNewDrawing');
  for (const [x, y] of spots.slice(1)) {
    tool.pointerMove?.(x, y);
  }
  tool.pointerUp?.('released');
}

/**
 * What a gesture the tool drops leaves: no drawing placed, and the tool still taking the next stroke whole, so
 * the one-anchor press and the cancelled release end on the same check.
 */
function expectReadyForNextStroke(tool: ChartTool): void {
  expect(drawingsOn(tool).drawingIds()).toEqual([]);
  drawStroke(tool, THREE_SPOT_STROKE);
  expect(recordPoints(tool)).toHaveLength(THREE_SPOT_STROKE.length);
}

/** The anchor one stroke case draws for this index: a time and a price of its own, so anchors compare by value. */
function anchorAt(index: number): GeometricAnchor {
  return { timeMs: index * 1_000, price: index };
}

/** The pane point `steps` reaches along the pane, one reach apart, so the stroke takes every one of them. */
function spotAlong(steps: number): PanePoint {
  return { x: steps * FREEHAND_REACH_PX, y: 0 };
}

test('a stroke of stretches too short to split is smoothed into the mean of the points around each one', () => {
  const drawn: readonly PanePoint[] = [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    { x: 5, y: 5 },
  ];
  // Every point is the mean of its own and the four points either side of it, indexes held inside the list,
  // and the polyline ends exactly on the last point drawn.
  expect(smoothStrokePoints(drawn)).toEqual([
    { x: 2, y: 1.5 },
    { x: 3, y: 2 },
    { x: 5, y: 5 },
  ]);
});

test('a stretch of twenty pixels is split into four equal parts before its points are smoothed', () => {
  const drawn: readonly PanePoint[] = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
  ];
  // Four parts of five pixels put a point at 0, 5, 10, 15 and 20, each then the mean of the five offsets
  // around it, and the polyline ends exactly on the point drawn last.
  expect(smoothStrokePoints(drawn)).toEqual([
    { x: 5, y: 0 },
    { x: 7.5, y: 0 },
    { x: 10, y: 0 },
    { x: 12.5, y: 0 },
    { x: 20, y: 0 },
  ]);
});

test('a stroke takes an anchor once the pointer stands two pixels from the anchor drawn last', () => {
  const stroke = new FreehandStroke();
  expect(stroke.add({ x: 0, y: 0 }, anchorAt(0))).toBe(true);
  expect(stroke.add({ x: 1, y: 1 }, anchorAt(1))).toBe(false);
  expect(stroke.add({ x: 2, y: 0 }, anchorAt(2))).toBe(true);
  expect(stroke.add({ x: 2, y: 1 }, anchorAt(3))).toBe(false);
  expect(stroke.add({ x: 2, y: 2 }, anchorAt(4))).toBe(true);
  expect(stroke.anchors()).toEqual([anchorAt(0), anchorAt(2), anchorAt(4)]);
});

test('a press and the moves under the button place one drawing of the anchors they drew', () => {
  const tool = freehandTool();
  drawStroke(tool, THREE_SPOT_STROKE);
  expect(recordPoints(tool)).toHaveLength(THREE_SPOT_STROKE.length);
});

test('a magnet moves no anchor of a stroke, the first one included', () => {
  const rawTool = freehandTool();
  drawStroke(rawTool, THREE_SPOT_STROKE);

  const magnetHost = { ...createPreviewToolHost(), magnetPriceAt: () => SNAPPED_PRICE };
  const magnetTool = new (pointDrawingToolOf(FREEHAND_TOOL_SPEC))(magnetHost);
  drawStroke(magnetTool, THREE_SPOT_STROKE);
  expect(recordPoints(magnetTool)).toEqual(recordPoints(rawTool));
});

test('a move less than two pixels from the last anchor draws nothing', () => {
  const tool = freehandTool();
  drawStroke(tool, [THREE_SPOT_STROKE[0], ONE_PIXEL_PAST_FIRST, THREE_SPOT_STROKE[1]]);
  expect(recordPoints(tool)).toHaveLength(2);
});

test('a stroke of one anchor places nothing and the tool goes on drawing', () => {
  const tool = freehandTool();
  pressAt(tool, THREE_SPOT_STROKE[0]);
  expectReadyForNextStroke(tool);
});

test('Escape drops the stroke being drawn and leaves the tool ready for the next one', () => {
  const tool = freehandTool();
  tool.pointerDown?.(THREE_SPOT_STROKE[0][0], THREE_SPOT_STROKE[0][1], 'startNewDrawing');
  tool.pointerMove?.(THREE_SPOT_STROKE[1][0], THREE_SPOT_STROKE[1][1]);
  tool.cancelGesture?.();
  tool.pointerUp?.('released');
  expectReadyForNextStroke(tool);
});

test('the tool stays picked after a stroke and reports the drawing it placed', () => {
  const recorded = recordingHost();
  const tool = new (pointDrawingToolOf(FREEHAND_TOOL_SPEC))(recorded.host);
  drawStroke(tool, THREE_SPOT_STROKE);
  expect(recorded.placedIds).toHaveLength(1);
  expect(recorded.toolReturns()).toBe(0);
});

test('a stroke that fills the record drops every second inner anchor, keeps both ends and spreads out', () => {
  const stroke = new FreehandStroke();
  for (let index = 0; index < FREEHAND_POINT_BOUND; index += 1) {
    stroke.add(spotAlong(index), anchorAt(index));
  }
  const anchors = stroke.anchors();
  expect(anchors).toHaveLength(FREEHAND_POINT_BOUND / 2 + 1);
  expect(anchors[0]).toEqual(anchorAt(0));
  expect(anchors[anchors.length - 1]).toEqual(anchorAt(FREEHAND_POINT_BOUND - 1));

  // The reach doubles with the thinning, so a move the stroke took before it now adds nothing.
  const lastSpot = (FREEHAND_POINT_BOUND - 1) * FREEHAND_REACH_PX;
  expect(stroke.add({ x: lastSpot + FREEHAND_REACH_PX, y: 0 }, anchorAt(FREEHAND_POINT_BOUND))).toBe(false);
  expect(stroke.add({ x: lastSpot + THINNED_REACH_PX, y: 0 }, anchorAt(FREEHAND_POINT_BOUND))).toBe(true);
});

test('a stroke drawn left of the oldest bar keeps every anchor, on the slots before the loaded history', () => {
  const tool = new (pointDrawingToolOf(FREEHAND_TOOL_SPEC))(previewHostScrolledPastHistory());
  drawStroke(tool, STROKE_LEFT_OF_HISTORY);
  expect(recordPoints(tool).map((point) => point.timeMs)).toEqual(TIMES_LEFT_OF_HISTORY);
});

test('a tool that places one anchor per press still refuses a press left of the oldest bar', () => {
  const tool = new (pointDrawingToolOf(PRESS_ONLY_TOOL_SPEC))(previewHostScrolledPastHistory());
  pressAt(tool, PRESS_LEFT_OF_HISTORY);
  expect(drawingsOn(tool).drawingIds()).toEqual([]);
});
