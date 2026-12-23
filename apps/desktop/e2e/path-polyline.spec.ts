import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { fromDrawingPoint, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import type { GeometricHandle } from '../src/features/tools/geometry/pointDrawingTool';
import { LEFT_END_INPUT_ID, RIGHT_END_INPUT_ID, readLineEnd } from '../src/features/tools/lines/lineSettings';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
import { polylineHandles } from '../src/features/tools/shapes/multiPointShape';
import { pathArrowEnds, pathPlugin } from '../src/features/tools/shapes/pathPlugin';
import { polylinePlugin } from '../src/features/tools/shapes/polylinePlugin';
import {
  SHAPE_BACKGROUND_STYLE_ID,
  readShapeBackground,
  readShapeBorder,
} from '../src/features/tools/shapes/shapeSettings';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import {
  drawingsOn,
  polylinePointsAfterNearFirstPress,
  pressAt,
  recordPoints,
  toolOf,
  type ExportedPoint,
  type PaneSpot,
} from './helpers/multiPointPlacement';

/**
 * The path and the polyline: the presses that place one drawing of each, the press that ends it, the press that
 * closes a polyline on its first point, the ending press the tool drops, the bound of points one record holds,
 * the hits an open and a closed outline answer, the drag that closes a polyline, the drag of a closed outline's
 * joint, the handles a polyline shows, the arrowhead a path wears and the drawing Escape drops.
 * Pure Node, no browser: every press and every drag goes straight to the tool class on the host that maps a pane
 * point to a time and a price, and the defaults are read from the record the drawing was placed into.
 */

/** One drawing of a tool, with the plugin that placed it so a case can re-resolve its settings. */
interface PlacedTool {
  readonly plugin: ChartToolPlugin;
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** The colour a path starts its record with. */
const PATH_COLOR = '#2962ff';

/** The colour a polyline starts its record with, which its background is the same colour at a fifth of it. */
const POLYLINE_COLOR = '#00bcd4';

/** The line width both tools start at, in CSS px. */
const ROW_LINE_WIDTH = 2;

/** The opacity a polyline's background starts at, as a whole percent of its own colour. */
const POLYLINE_BACKGROUND_OPACITY_PERCENT = 20;

/** The tools under test: the path, which never closes, and the polyline, which closes on its first point. */
const MULTI_POINT_PLUGINS: readonly ChartToolPlugin[] = [pathPlugin, polylinePlugin];

/** Three presses naming a right triangle: the first round its corner, the last at its foot. */
const TRIANGLE_PRESSES: readonly PaneSpot[] = [
  [100, 100],
  [200, 100],
  [200, 200],
];

/** The triangle's first press, which is the end a polyline closes on. */
const TRIANGLE_FIRST: PaneSpot = TRIANGLE_PRESSES[0];

/** The triangle's second press. */
const TRIANGLE_SECOND: PaneSpot = TRIANGLE_PRESSES[1];

/** A press 8 px below the triangle's last point: inside the ending distance, so it ends the drawing. */
const NEAR_TRIANGLE_LAST: PaneSpot = [200, 208];

/** A press 12 px below the triangle's last point: past the ending distance, so it adds a point. */
const PAST_TRIANGLE_LAST: PaneSpot = [200, 212];

/** A press 4 px below the triangle's first point: inside the ending distance, so it closes a polyline. */
const NEAR_TRIANGLE_FIRST: PaneSpot = [100, 104];

/** A press 8 px below the triangle's first point, which stands near the first end and far from the last. */
const NEAR_TRIANGLE_FIRST_BY_EIGHT: PaneSpot = [100, 108];

/** A press 6 px below the triangle's second point, which ends a drawing of two points only. */
const NEAR_TRIANGLE_SECOND: PaneSpot = [200, 106];

/** The triangle, then a press on its last point: the presses that place an open three-point drawing. */
const OPEN_TRIANGLE_PRESSES: readonly PaneSpot[] = [...TRIANGLE_PRESSES, NEAR_TRIANGLE_LAST];

/** Four presses naming an open square: the line from its last corner back to its first is not drawn. */
const SQUARE_PRESSES: readonly PaneSpot[] = [
  [100, 100],
  [200, 100],
  [200, 200],
  [100, 200],
];

/** A press 6 px below the square's last corner: inside the ending distance, ending the square open. */
const END_OPEN_SQUARE: PaneSpot = [100, 206];

/** A press 4 px below the square's first corner: inside the ending distance, closing its outline. */
const END_CLOSED_SQUARE: PaneSpot = [100, 104];

/** The square's last corner, which is the handle a drag of its last point grabs. */
const SQUARE_LAST: PaneSpot = SQUARE_PRESSES[3];

/** The square's first corner, which is the one handle a closed outline shows at its joint. */
const SQUARE_JOINT: PaneSpot = SQUARE_PRESSES[0];

/** Where a first-point drag lands: 4 px above the square's last corner, so the two ends meet. */
const NEAR_SQUARE_LAST_BY_DRAG: PaneSpot = [100, 196];

/** A pane point inside the square, fifty pixels clear of every side. */
const INSIDE_SQUARE: PaneSpot = [150, 150];

/** A pane point on the square's left side: the line an open outline leaves out and a closed one draws. */
const ON_OPEN_SIDE: PaneSpot = [100, 150];

/** A pane point on the square's bottom side, a line an open outline draws as well as a closed one. */
const ON_DRAWN_SIDE: PaneSpot = [150, 200];

/** A pane point well outside the square and clear of every line it draws. */
const OUTSIDE_SQUARE: PaneSpot = [300, 300];

/** The pane points of a path drawn right to left: the first press on the pane's right, the last on its left. */
const RIGHT_TO_LEFT_POINTS: readonly PanePoint[] = [
  { x: 200, y: 100 },
  { x: 150, y: 140 },
  { x: 100, y: 100 },
];

/** Where the bound's first press lands: no later press comes within the ending distance of it. */
const BOUND_FIRST_SPOT: PaneSpot = [100, 100];

/** The two spots the bound's later presses alternate between, each past the ending distance from the others. */
const BOUND_SECOND_SPOT: PaneSpot = [120, 100];
const BOUND_THIRD_SPOT: PaneSpot = [100, 140];

/** The most points one record holds, which the press adding the last of them finishes. */
const DRAWING_POINT_BOUND = 2000;

/** The setting key that shows a shape's background, which a hidden one turns off. */
const SHAPE_BACKGROUND_VISIBLE_KEY = `${SHAPE_BACKGROUND_STYLE_ID}.visible`;

/** The order the shapes section lists its tools in, which the flyout reads off the registry. */
const SHAPE_SECTION_ORDER: readonly string[] = [
  'rectangle',
  'rotatedRectangle',
  'path',
  'circle',
  'ellipse',
  'polyline',
  'triangle',
  'arc',
  'curve',
  'doubleCurve',
];

/** One drawing these presses place, which the tool must have committed by the last of them. */
function placeTool(plugin: ChartToolPlugin, presses: readonly PaneSpot[]): PlacedTool {
  const tool = toolOf(plugin);
  for (const spot of presses) {
    pressAt(tool, spot);
  }
  const drawingIds = drawingsOn(tool).drawingIds();
  expect(drawingIds).toHaveLength(1);
  return { plugin, tool, drawingId: drawingIds[0] };
}

/** The anchors the exported points name, which a polyline of the shape tools stores as a time and a price. */
function anchorsOfPoints(points: readonly ExportedPoint[]): readonly GeometricAnchor[] {
  return points.map((point) => {
    const anchor = fromDrawingPoint(point, 'timePrice');
    if (anchor === undefined) {
      throw new Error('a recorded point names no time and a price');
    }
    return anchor;
  });
}

/** The settings the record of the one drawing a tool holds carries. */
function recordSettings(tool: ChartTool): SettingValues {
  const drawings = drawingsOn(tool);
  const settings = drawings.settingsShown(drawings.drawingIds()[0]);
  if (settings === undefined) {
    throw new Error('the drawing shows no settings');
  }
  return settings;
}

/** The keys of the record's style rows that belong to its background, which a never-filled tool has none of. */
function backgroundRowKeys(tool: ChartTool): readonly string[] {
  return Object.keys(recordSettings(tool)).filter((key) => key.startsWith(SHAPE_BACKGROUND_STYLE_ID));
}

/** Hides a placed polyline's background, so only the lines it draws select it. */
function hideBackground(placed: PlacedTool): void {
  const settings = resolveSettingValues(placed.plugin, { [SHAPE_BACKGROUND_VISIBLE_KEY]: false });
  drawingsOn(placed.tool).setSettings(placed.drawingId, settings);
}

/** Whether the placed drawing's own hit test covers a pane point. */
function hitsAt(placed: PlacedTool, [x, y]: PaneSpot): boolean {
  return drawingsOn(placed.tool).hits(placed.drawingId, x, y);
}

/** Drags a placed drawing's handle: the press grabs it, the move drags it and the release commits the edit. */
function dragAnchor(tool: ChartTool, drawingId: string, from: PaneSpot, to: PaneSpot): void {
  drawingsOn(tool).select(drawingId);
  expect(tool.pointerDown?.(from[0], from[1], 'editExistingDrawing')).toBe(true);
  tool.pointerMove?.(to[0], to[1]);
  tool.pointerUp?.('released');
}

/** The handles a polyline shows for the drawing these presses place, on the host that resolved its points. */
function placedPolylineHandles(presses: readonly PaneSpot[]): readonly GeometricHandle[] {
  const host = createPreviewToolHost();
  const tool = new polylinePlugin.toolClass(host);
  for (const spot of presses) {
    pressAt(tool, spot);
  }
  const context = {
    host,
    anchors: anchorsOfPoints(recordPoints(tool)),
    settings: recordSettings(tool),
    drawingId: drawingsOn(tool).drawingIds()[0],
    selected: true,
    hovered: false,
    isPreview: false,
  };
  return polylineHandles(context);
}

/** Whether the last point of a drawing stands on its first one, which is how a closed outline is stored. */
function lastPointStandsOnFirst(points: readonly ExportedPoint[]): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  return first.timeMs === last.timeMs && first.price === last.price;
}

test('the registry lists the shapes section with the path and the polyline in their places', () => {
  const shapeIds = CHART_TOOL_PLUGINS.filter((plugin) => SHAPE_SECTION_ORDER.includes(plugin.id)).map(
    (plugin) => plugin.id,
  );
  expect(shapeIds).toEqual(SHAPE_SECTION_ORDER);
});

test('a press within ten pixels of the last point ends a path and a polyline', () => {
  for (const plugin of MULTI_POINT_PLUGINS) {
    const placed = placeTool(plugin, [...TRIANGLE_PRESSES, NEAR_TRIANGLE_LAST]);
    expect(recordPoints(placed.tool)).toHaveLength(TRIANGLE_PRESSES.length);
  }
});

test('a press further than ten pixels from the last point goes on placing', () => {
  for (const plugin of MULTI_POINT_PLUGINS) {
    const tool = toolOf(plugin);
    for (const spot of TRIANGLE_PRESSES) {
      pressAt(tool, spot);
    }
    pressAt(tool, PAST_TRIANGLE_LAST);
    expect(drawingsOn(tool).drawingIds()).toEqual([]);
    pressAt(tool, PAST_TRIANGLE_LAST);
    expect(recordPoints(tool)).toHaveLength(TRIANGLE_PRESSES.length + 1);
  }
});

test('the ending press with fewer than two points changes nothing and the placement goes on', () => {
  for (const plugin of MULTI_POINT_PLUGINS) {
    const tool = toolOf(plugin);
    pressAt(tool, TRIANGLE_FIRST);
    pressAt(tool, NEAR_TRIANGLE_FIRST);
    expect(drawingsOn(tool).drawingIds()).toEqual([]);

    pressAt(tool, TRIANGLE_SECOND);
    pressAt(tool, NEAR_TRIANGLE_SECOND);
    expect(recordPoints(tool)).toHaveLength(2);
  }
});

test('a press within ten pixels of the first point closes a polyline of three points', () => {
  const placed = placeTool(polylinePlugin, [...TRIANGLE_PRESSES, NEAR_TRIANGLE_FIRST]);
  const points = recordPoints(placed.tool);
  expect(points).toHaveLength(TRIANGLE_PRESSES.length + 1);
  expect(lastPointStandsOnFirst(points)).toBe(true);
});

test('a polyline of two points is not closed by a press near its first point', () => {
  const points = polylinePointsAfterNearFirstPress(
    [TRIANGLE_FIRST, TRIANGLE_SECOND],
    NEAR_TRIANGLE_FIRST,
    NEAR_TRIANGLE_FIRST,
  );
  expect(points).toHaveLength(3);
  expect(lastPointStandsOnFirst(points)).toBe(false);
});

test('the distance to the last point is judged before the distance to the first', () => {
  const points = polylinePointsAfterNearFirstPress(
    [TRIANGLE_FIRST, TRIANGLE_SECOND],
    NEAR_TRIANGLE_FIRST_BY_EIGHT,
    NEAR_TRIANGLE_FIRST,
  );
  expect(points).toHaveLength(3);
  expect(lastPointStandsOnFirst(points)).toBe(false);
});

test('the press that adds the two-thousandth point finishes the drawing', () => {
  for (const plugin of MULTI_POINT_PLUGINS) {
    const tool = toolOf(plugin);
    pressAt(tool, BOUND_FIRST_SPOT);
    for (let index = 1; index < DRAWING_POINT_BOUND; index += 1) {
      pressAt(tool, index % 2 === 0 ? BOUND_THIRD_SPOT : BOUND_SECOND_SPOT);
    }
    expect(recordPoints(tool)).toHaveLength(DRAWING_POINT_BOUND);
  }
});

test('the defaults a path is placed with are read from its record', () => {
  const placed = placeTool(pathPlugin, OPEN_TRIANGLE_PRESSES);
  const border = readShapeBorder(recordSettings(placed.tool));
  expect(border.visible).toBe(true);
  expect(border.color).toBe(PATH_COLOR);
  expect(border.width).toBe(ROW_LINE_WIDTH);
  expect(border.style).toBe('solid');
  expect(readLineEnd(recordSettings(placed.tool), LEFT_END_INPUT_ID)).toBe('normal');
  expect(readLineEnd(recordSettings(placed.tool), RIGHT_END_INPUT_ID)).toBe('arrow');
  expect(backgroundRowKeys(placed.tool)).toEqual([]);
});

test('a path drawn right to left wears its arrowhead on its last point', () => {
  const settings = resolveSettingValues(pathPlugin, {});
  const lastPoint = RIGHT_TO_LEFT_POINTS[RIGHT_TO_LEFT_POINTS.length - 1];
  const pointBeforeLast = RIGHT_TO_LEFT_POINTS[RIGHT_TO_LEFT_POINTS.length - 2];
  expect(pathArrowEnds(RIGHT_TO_LEFT_POINTS, settings)).toEqual([{ tip: lastPoint, behind: pointBeforeLast }]);
});

test('the defaults a polyline is placed with are read from its record', () => {
  const placed = placeTool(polylinePlugin, OPEN_TRIANGLE_PRESSES);
  const settings = recordSettings(placed.tool);
  const border = readShapeBorder(settings);
  expect(border.color).toBe(POLYLINE_COLOR);
  expect(border.width).toBe(ROW_LINE_WIDTH);
  expect(border.style).toBe('solid');

  const background = readShapeBackground(settings);
  expect(background.visible).toBe(true);
  expect(background.color).toBe(withOpacityPercent(POLYLINE_COLOR, POLYLINE_BACKGROUND_OPACITY_PERCENT));
});

test('a path is hit on a line it draws and never inside it', () => {
  const placed = placeTool(pathPlugin, [...SQUARE_PRESSES, END_OPEN_SQUARE]);
  expect(hitsAt(placed, ON_DRAWN_SIDE)).toBe(true);
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(false);
  expect(hitsAt(placed, OUTSIDE_SQUARE)).toBe(false);
});

test('an open polyline is hit on the lines it draws and inside only while its background is shown', () => {
  const placed = placeTool(polylinePlugin, [...SQUARE_PRESSES, END_OPEN_SQUARE]);
  expect(hitsAt(placed, ON_DRAWN_SIDE)).toBe(true);
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(true);
  expect(hitsAt(placed, OUTSIDE_SQUARE)).toBe(false);

  hideBackground(placed);
  expect(hitsAt(placed, ON_DRAWN_SIDE)).toBe(true);
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(false);
  expect(hitsAt(placed, ON_OPEN_SIDE)).toBe(false);
});

test('a closed polyline is hit on the line its closing press draws', () => {
  const placed = placeTool(polylinePlugin, [...SQUARE_PRESSES, END_CLOSED_SQUARE]);
  hideBackground(placed);
  expect(hitsAt(placed, ON_OPEN_SIDE)).toBe(true);
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(false);
});

test('dragging the last point of an open polyline within ten pixels of the first closes it', () => {
  const placed = placeTool(polylinePlugin, [...SQUARE_PRESSES, END_OPEN_SQUARE]);
  hideBackground(placed);
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(false);

  dragAnchor(placed.tool, placed.drawingId, SQUARE_LAST, END_CLOSED_SQUARE);

  const points = recordPoints(placed.tool);
  expect(points).toHaveLength(SQUARE_PRESSES.length);
  expect(lastPointStandsOnFirst(points)).toBe(true);
  // The line the closing drag drew now runs from the third corner back to the first, across the square.
  expect(hitsAt(placed, INSIDE_SQUARE)).toBe(true);
});

test('dragging the first point of an open polyline within ten pixels of the last closes it', () => {
  const placed = placeTool(polylinePlugin, [...SQUARE_PRESSES, END_OPEN_SQUARE]);
  dragAnchor(placed.tool, placed.drawingId, SQUARE_PRESSES[0], NEAR_SQUARE_LAST_BY_DRAG);

  const points = recordPoints(placed.tool);
  expect(points).toHaveLength(SQUARE_PRESSES.length);
  expect(lastPointStandsOnFirst(points)).toBe(true);
});

test('dragging the joint of a closed polyline far away moves both copies of it and keeps it closed', () => {
  const placed = placeTool(polylinePlugin, [...SQUARE_PRESSES, END_CLOSED_SQUARE]);
  const jointBefore = recordPoints(placed.tool)[0];

  dragAnchor(placed.tool, placed.drawingId, SQUARE_JOINT, OUTSIDE_SQUARE);

  const points = recordPoints(placed.tool);
  expect(points).toHaveLength(SQUARE_PRESSES.length + 1);
  expect(lastPointStandsOnFirst(points)).toBe(true);
  expect(points[0].price).not.toBe(jointBefore.price);
});

test('a closed polyline shows one handle per corner, no extra one for the copy it repeats', () => {
  expect(placedPolylineHandles([...SQUARE_PRESSES, END_CLOSED_SQUARE])).toHaveLength(SQUARE_PRESSES.length);
  expect(placedPolylineHandles([...SQUARE_PRESSES, END_OPEN_SQUARE])).toHaveLength(SQUARE_PRESSES.length);
});

test('Escape while placing drops the unfinished drawing', () => {
  for (const plugin of MULTI_POINT_PLUGINS) {
    const tool = toolOf(plugin);
    pressAt(tool, TRIANGLE_FIRST);
    pressAt(tool, TRIANGLE_SECOND);
    tool.cancelGesture?.();
    expect(drawingsOn(tool).drawingIds()).toEqual([]);

    pressAt(tool, TRIANGLE_FIRST);
    pressAt(tool, TRIANGLE_SECOND);
    expect(drawingsOn(tool).drawingIds()).toEqual([]);
    pressAt(tool, NEAR_TRIANGLE_SECOND);
    expect(recordPoints(tool)).toHaveLength(2);
  }
});
