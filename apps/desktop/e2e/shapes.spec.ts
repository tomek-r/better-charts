import { expect, test } from '@playwright/test';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { pointDrawingToolOf } from '../src/features/tools/geometry/pointDrawingTool';
import { EXTEND_LEFT_INPUT_ID, EXTEND_RIGHT_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
import { arcPlugin } from '../src/features/tools/shapes/arcPlugin';
import { circlePlugin } from '../src/features/tools/shapes/circlePlugin';
import { curvePlugin, doubleCurvePlugin } from '../src/features/tools/shapes/curvePlugin';
import { ellipsePlugin } from '../src/features/tools/shapes/ellipsePlugin';
import { rectanglePlugin } from '../src/features/tools/shapes/rectanglePlugin';
import { rotatedRectanglePlugin } from '../src/features/tools/shapes/rotatedRectanglePlugin';
import { SHAPE_BACKGROUND_STYLE_ID } from '../src/features/tools/shapes/shapeSettings';
import { trianglePlugin } from '../src/features/tools/shapes/trianglePlugin';
import {
  isToolShortcut,
  toolShortcutLabel,
  type ShortcutKeyPress,
  type ToolShortcut,
} from '../src/shared/ui/keyboard/shortcutKeys';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The shape tools: the presses that place one drawing of each, the hit tests of the rectangle and the curve over
 * the reach their Extend switches paint, the drags of the rectangle's handles, the outline hit test the rotated
 * rectangle and the triangle share, and the keyboard binding the Rectangle declares. Pure Node, no browser: every
 * press, drag and release goes straight to the tool class on the host that maps a pointer to a time and a price,
 * and the shortcut cases read the declared bindings the key handler and the flyout read.
 */

/** A pane point in CSS px on the preview host. */
type PaneSpot = readonly [number, number];

/** What one test puts on top of a plugin's own default settings. */
type SettingOverrides = NonNullable<Parameters<typeof resolveSettingValues>[1]>;

/** The drawings surface a shape tool holds the drawings it placed on. */
type DrawingsSurface = NonNullable<ChartTool['drawings']>;

/** One anchor as the drawings export it: the host's own time for it and the price it sits at. */
type ExportedAnchor = ReturnType<DrawingsSurface['exportRecords']>[number]['points'][number];

/** An exported anchor whose time and price the host resolved, so a test reads both as plain values. */
type KnownExportedAnchor = ExportedAnchor & {
  readonly timeMs: number;
  readonly price: string;
};

/** One shape tool and the presses that place one drawing of it. */
interface ShapePlacement {
  readonly plugin: ChartToolPlugin;
  readonly presses: readonly PaneSpot[];
}

/** One curve tool and how many anchors one drawing of it stores, past the two presses that place it. */
interface CurveAnchorCount {
  readonly plugin: ChartToolPlugin;
  readonly anchorCount: number;
}

/** One shape placed on the preview host: the tool that holds it and the id it holds it under. */
interface PlacedShape {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** The setting key that shows the shape's background, which a hidden one turns off. */
const SHAPE_BACKGROUND_VISIBLE_KEY = `${SHAPE_BACKGROUND_STYLE_ID}.visible`;

/** The rectangle's two presses: its top left corner and the corner diagonally opposite it. */
const RECTANGLE_PRESSES: readonly PaneSpot[] = [
  [20, 100],
  [120, 300],
];

/** The rotated rectangle's three presses: its axis' two ends, then a point off that axis. */
const ROTATED_RECTANGLE_PRESSES: readonly PaneSpot[] = [
  [20, 100],
  [120, 200],
  [60, 200],
];

/** The triangle's three presses: its three corners. */
const TRIANGLE_PRESSES: readonly PaneSpot[] = [
  [20, 100],
  [120, 300],
  [160, 100],
];

/** The circle's centre: its first press, its centre handle, and a point well inside the circle. */
const CIRCLE_CENTRE: PaneSpot = [100, 150];

/** The circle's edge point: its second press, three bars right of its centre. */
const CIRCLE_EDGE: PaneSpot = [160, 150];

/** The circle's two presses: its centre and a point on its edge. */
const CIRCLE_PRESSES: readonly PaneSpot[] = [CIRCLE_CENTRE, CIRCLE_EDGE];

/** Where the circle's centre handle is dragged to: two bars later and forty pixels lower. */
const CIRCLE_CENTRE_DRAG_TARGET: PaneSpot = [140, 190];

/** The ellipse's three presses: one axis' two ends, then a point forty pixels off that axis. */
const ELLIPSE_PRESSES: readonly PaneSpot[] = [
  [60, 140],
  [160, 140],
  [100, 100],
];

/** A pane point well inside the ellipse: forty pixels left of its centre, on its own axis. */
const INSIDE_ELLIPSE: PaneSpot = [100, 140];

/** A pane point on the ellipse's outline: the end of its axis. */
const ON_ELLIPSE_OUTLINE: PaneSpot = [160, 140];

/** The arc's three presses: its chord's two ends, then a point forty pixels above that chord. */
const ARC_PRESSES: readonly PaneSpot[] = [
  [40, 160],
  [160, 160],
  [100, 120],
];

/** The handle on the second end of the arc's chord. */
const ARC_CHORD_END_HANDLE: PaneSpot = [160, 160];

/** Where the arc's second chord end is dragged to: two bars back along the chord it already lies on. */
const ARC_CHORD_END_DRAG_TARGET: PaneSpot = [120, 160];

/** The top of the arc once its second end moved: the chord's new middle, forty pixels above the chord. */
const ARC_TOP_AFTER_DRAG: PaneSpot = [80, 120];

/** The curves' two presses: a flat chord 120 px long, so the points they add sit 18 px off its middle. */
const CURVE_PRESSES: readonly PaneSpot[] = [
  [40, 160],
  [160, 160],
];

/** The curves' two presses the other way round, so the chord's smaller-x end is the one placed last. */
const RIGHT_TO_LEFT_CURVE_PRESSES: readonly PaneSpot[] = [
  [160, 160],
  [40, 160],
];

/** A pane point on the stroke Extend left carries out past the smaller-x end of the right-to-left curve. */
const ON_LEFT_EXTENSION: PaneSpot = [10, 182.5];

/** The handle on the point the curve's last press adds: the chord's middle, 18 px below it. */
const CURVE_BEND_HANDLE: PaneSpot = [100, 178];

/** Where the curve's bend handle is dragged to: two bars later and lower down. */
const CURVE_BEND_DRAG_TARGET: PaneSpot = [140, 200];

/** A pane point between the curve and its chord, further off the curve than the hit tolerance. */
const INSIDE_CURVE: PaneSpot = [100, 170];

/** How many anchors one drawing of each curve stores: its two presses and the points its last one adds. */
const CURVE_ANCHOR_COUNTS: readonly CurveAnchorCount[] = [
  { plugin: curvePlugin, anchorCount: 3 },
  { plugin: doubleCurvePlugin, anchorCount: 4 },
];

/** The shape tools, in registry order, with the presses that place one drawing of each. */
const SHAPE_PLACEMENTS: readonly ShapePlacement[] = [
  { plugin: rectanglePlugin, presses: RECTANGLE_PRESSES },
  { plugin: rotatedRectanglePlugin, presses: ROTATED_RECTANGLE_PRESSES },
  { plugin: circlePlugin, presses: CIRCLE_PRESSES },
  { plugin: ellipsePlugin, presses: ELLIPSE_PRESSES },
  { plugin: trianglePlugin, presses: TRIANGLE_PRESSES },
  { plugin: arcPlugin, presses: ARC_PRESSES },
  { plugin: curvePlugin, presses: CURVE_PRESSES },
  { plugin: doubleCurvePlugin, presses: CURVE_PRESSES },
];

/** How many CSS px the preview host maps to one minute bar. */
const PX_PER_M1_BAR = 20;

/** How long one minute bar lasts, in the milliseconds the drawings export their times in. */
const M1_BAR_MS = 60_000;

/** A pane point right of the rectangle's own right side, inside the reach Extend right paints out. */
const BEYOND_OWN_RIGHT_SIDE: PaneSpot = [300, 200];

/** A pane point on the vertical border Extend right drops, away from the other borders and the middle line. */
const DROPPED_VERTICAL_BORDER: PaneSpot = [120, 150];

/** The middle of the rectangle's right side, the handle whose drag names a time alone. */
const RIGHT_SIDE_HANDLE: PaneSpot = [120, 200];

/** Where the right side handle is dragged to: two bars later, at a price a side handle never names. */
const RIGHT_SIDE_DRAG_TARGET: PaneSpot = [160, 260];

/** The rectangle's top right corner, the handle whose drag names a time and a price. */
const TOP_RIGHT_CORNER_HANDLE: PaneSpot = [120, 100];

/** Where the top right corner is dragged to: two bars later and 40 px above the rectangle's old top. */
const TOP_RIGHT_DRAG_TARGET: PaneSpot = [160, 60];

/** A pane point inside the rectangle once a handle drag took its right side out past the old one. */
const INSIDE_WIDENED_BOX: PaneSpot = [140, 200];

/** A pane point the rectangle still covers above the bottom the side handle leaves alone. */
const ABOVE_UNTOUCHED_BOTTOM: PaneSpot = [70, 270];

/** A pane point inside the rectangle once the corner drag raised its top. */
const INSIDE_RAISED_BOX: PaneSpot = [70, 80];

/** One click on the pane as the tool receives it: the pointer down and back up on the same spot. */
function clickPane(tool: ChartTool, x: number, y: number): void {
  tool.pointerDown?.(x, y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The drawings a tool holds the drawings it placed on, which every shape tool provides. */
function drawingsOf(tool: ChartTool): DrawingsSurface {
  const drawings = tool.drawings;
  if (!drawings) {
    throw new Error('the shape tool holds no drawings');
  }
  return drawings;
}

/** The one drawing the presses placed, as the id the tool holds it under. */
function placedDrawingId(tool: ChartTool): string {
  const drawingIds = drawingsOf(tool).drawingIds();
  expect(drawingIds).toHaveLength(1);
  return drawingIds[0];
}

/** The settings a shape is placed under: its background shown, so its inside is hit, plus the test's own. */
function shapeSettings(plugin: ChartToolPlugin, overrides: SettingOverrides) {
  return resolveSettingValues(plugin, { [SHAPE_BACKGROUND_VISIBLE_KEY]: true, ...overrides });
}

/** One drawing of a shape placed on the preview host, under the settings the test asks for. */
function placeShape(
  plugin: ChartToolPlugin,
  presses: readonly PaneSpot[],
  overrides: SettingOverrides = {},
): PlacedShape {
  const tool = new plugin.toolClass(createPreviewToolHost());
  for (const [x, y] of presses) {
    clickPane(tool, x, y);
  }
  const drawingId = placedDrawingId(tool);
  drawingsOf(tool).setSettings(drawingId, shapeSettings(plugin, overrides));
  return { tool, drawingId };
}

/** Whether the placed drawing's own hit test covers a pane point. */
function hitsAt(placed: PlacedShape, [x, y]: PaneSpot): boolean {
  return drawingsOf(placed.tool).hits(placed.drawingId, x, y);
}

/** The anchor with the time and the price the host resolved for it, or an error naming the part it left out. */
function knownAnchor(anchor: ExportedAnchor): KnownExportedAnchor {
  const { timeMs, price } = anchor;
  if (timeMs === null) {
    throw new Error('the exported anchor names no time');
  }
  if (price === null) {
    throw new Error('the exported anchor names no price');
  }
  return { ...anchor, timeMs, price };
}

/** The anchors the drawings export for the one drawing a tool holds, in the order they were placed. */
function exportedAnchors(tool: ChartTool): readonly KnownExportedAnchor[] {
  const records = drawingsOf(tool).exportRecords();
  expect(records).toHaveLength(1);
  return records[0].points.map(knownAnchor);
}

/** The indexes of the anchors where two exports disagree on the one value the reader picks out. */
function changedAnchorIndexes(
  before: readonly KnownExportedAnchor[],
  after: readonly KnownExportedAnchor[],
  valueOf: (anchor: KnownExportedAnchor) => string | number,
): readonly number[] {
  const changed: number[] = [];
  for (const [index, anchor] of before.entries()) {
    if (valueOf(anchor) !== valueOf(after[index])) {
      changed.push(index);
    }
  }
  return changed;
}

/** How far a handle drag moves the time it names, on the host that maps 20 px to one minute bar. */
function draggedTimeMs(from: PaneSpot, to: PaneSpot): number {
  const barsDragged = (to[0] - from[0]) / PX_PER_M1_BAR;
  return barsDragged * M1_BAR_MS;
}

/** Drags a placed shape's handle: selects the drawing, presses the handle, moves to the target, releases. */
function dragHandle(placed: PlacedShape, from: PaneSpot, to: PaneSpot): void {
  drawingsOf(placed.tool).select(placed.drawingId);
  const grabbedHandle = placed.tool.pointerDown?.(from[0], from[1], 'editExistingDrawing');
  expect(grabbedHandle).toBe(true);
  placed.tool.pointerMove?.(to[0], to[1]);
  placed.tool.pointerUp?.('released');
}

/** A key press with the modifiers a case names held and the rest released. */
function keyPress(held: Partial<ShortcutKeyPress>): ShortcutKeyPress {
  return { code: '', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...held };
}

/** The binding a tool declares, which a case about shortcuts needs it to carry. */
function declaredShortcut(plugin: ChartToolPlugin): ToolShortcut {
  if (plugin.shortcut === undefined) {
    throw new Error(`the ${plugin.id} tool declares no shortcut`);
  }
  return plugin.shortcut;
}

/** The ids of the registered tools whose declared binding a press picks, the way the key handler picks one. */
function pickedToolIds(press: ShortcutKeyPress): string[] {
  return CHART_TOOL_PLUGINS.filter(
    (plugin) => plugin.shortcut !== undefined && isToolShortcut(press, plugin.shortcut),
  ).map((plugin) => plugin.id);
}

/** The key and the modifiers a declared binding claims, so two tools claiming one chord read alike. */
function shortcutClaim(shortcut: ToolShortcut): string {
  return `${shortcut.shift === true ? 'Shift+' : ''}${shortcut.code}`;
}

test('the rectangle shortcut picks the rectangle and Alt+R alone picks no tool', () => {
  // Option+Shift+R on macOS reports the same code as Alt+Shift+R elsewhere, so both pick the rectangle.
  const rectanglePress = keyPress({ code: 'KeyR', altKey: true, shiftKey: true });
  expect(pickedToolIds(rectanglePress)).toEqual(['rectangle']);
  // Alt+R alone belongs to the chart's reset view, so the rectangle claims the letter only with Shift.
  expect(pickedToolIds(keyPress({ code: 'KeyR', altKey: true }))).toEqual([]);
});

test('Ctrl or Cmd held with the rectangle shortcut picks no tool', () => {
  const ctrlHeld = keyPress({ code: 'KeyR', altKey: true, shiftKey: true, ctrlKey: true });
  expect(pickedToolIds(ctrlHeld)).toEqual([]);
  const cmdHeld = keyPress({ code: 'KeyR', altKey: true, shiftKey: true, metaKey: true });
  expect(pickedToolIds(cmdHeld)).toEqual([]);
});

test('the rectangle shortcut is labelled the way each platform writes it', () => {
  const rectangleShortcut = declaredShortcut(rectanglePlugin);
  expect(toolShortcutLabel(rectangleShortcut, true)).toBe('⌥⇧R');
  expect(toolShortcutLabel(rectangleShortcut, false)).toBe('Alt+Shift+R');
});

test('no two registered tools declare the same shortcut', () => {
  const claimed: string[] = [];
  for (const plugin of CHART_TOOL_PLUGINS) {
    if (plugin.shortcut !== undefined) {
      claimed.push(shortcutClaim(plugin.shortcut));
    }
  }
  expect(new Set(claimed).size).toBe(claimed.length);
});

test('the shape tools build and place one drawing with their own number of presses', () => {
  for (const { plugin, presses } of SHAPE_PLACEMENTS) {
    const tool = new plugin.toolClass(createPreviewToolHost());
    expect(typeof tool.pointerDown).toBe('function');
    for (const [index, [x, y]] of presses.entries()) {
      clickPane(tool, x, y);
      const completed = index === presses.length - 1;
      expect(drawingsOf(tool).drawingIds()).toHaveLength(completed ? 1 : 0);
    }
  }
});

test('a rectangle extended right is hit right of its own right side and is not without it', () => {
  const extended = placeShape(rectanglePlugin, RECTANGLE_PRESSES, { [EXTEND_RIGHT_INPUT_ID]: true });
  expect(hitsAt(extended, BEYOND_OWN_RIGHT_SIDE)).toBe(true);

  const plain = placeShape(rectanglePlugin, RECTANGLE_PRESSES);
  expect(hitsAt(plain, BEYOND_OWN_RIGHT_SIDE)).toBe(false);
});

test('the border Extend right drops is hit without Extend right and missed with the background hidden', () => {
  const hiddenBackground = placeShape(rectanglePlugin, RECTANGLE_PRESSES, {
    [EXTEND_RIGHT_INPUT_ID]: true,
    [SHAPE_BACKGROUND_VISIBLE_KEY]: false,
  });
  expect(hitsAt(hiddenBackground, DROPPED_VERTICAL_BORDER)).toBe(false);

  const plain = placeShape(rectanglePlugin, RECTANGLE_PRESSES);
  expect(hitsAt(plain, DROPPED_VERTICAL_BORDER)).toBe(true);
});

test('a side handle moves only its own coordinate', () => {
  const placed = placeShape(rectanglePlugin, RECTANGLE_PRESSES);
  const anchorsBefore = exportedAnchors(placed.tool);

  dragHandle(placed, RIGHT_SIDE_HANDLE, RIGHT_SIDE_DRAG_TARGET);
  const anchorsAfter = exportedAnchors(placed.tool);

  const movedTimes = changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.timeMs);
  expect(movedTimes).toHaveLength(1);
  const movedTimeIndex = movedTimes[0];
  const timeMoved = anchorsAfter[movedTimeIndex].timeMs - anchorsBefore[movedTimeIndex].timeMs;
  expect(timeMoved).toBe(draggedTimeMs(RIGHT_SIDE_HANDLE, RIGHT_SIDE_DRAG_TARGET));
  expect(changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.price)).toEqual([]);

  // The right side reached the pointer's time, so the widened box is hit past its old side.
  expect(hitsAt(placed, INSIDE_WIDENED_BOX)).toBe(true);
  // The bottom stayed on the price the handle does not name, so the box is still hit just above it.
  expect(hitsAt(placed, ABOVE_UNTOUCHED_BOTTOM)).toBe(true);
});

test('a corner handle moves one time and one price', () => {
  const placed = placeShape(rectanglePlugin, RECTANGLE_PRESSES);
  const anchorsBefore = exportedAnchors(placed.tool);

  dragHandle(placed, TOP_RIGHT_CORNER_HANDLE, TOP_RIGHT_DRAG_TARGET);
  const anchorsAfter = exportedAnchors(placed.tool);

  const movedTimes = changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.timeMs);
  const movedPrices = changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.price);
  expect(movedTimes).toHaveLength(1);
  expect(movedPrices).toHaveLength(1);
  // The corner names one anchor's time and the other anchor's price, so its other two values stayed.
  const movedTimeIndex = movedTimes[0];
  expect(movedPrices[0]).not.toBe(movedTimeIndex);
  const timeMoved = anchorsAfter[movedTimeIndex].timeMs - anchorsBefore[movedTimeIndex].timeMs;
  expect(timeMoved).toBe(draggedTimeMs(TOP_RIGHT_CORNER_HANDLE, TOP_RIGHT_DRAG_TARGET));

  // The corner took one anchor's time and the other's price, so the box grew both right and up.
  expect(hitsAt(placed, INSIDE_WIDENED_BOX)).toBe(true);
  expect(hitsAt(placed, INSIDE_RAISED_BOX)).toBe(true);
});

test('a rotated rectangle and a triangle are hit inside and missed outside', () => {
  const rotated = placeShape(rotatedRectanglePlugin, ROTATED_RECTANGLE_PRESSES);
  const insideRotated: PaneSpot = [70, 150];
  expect(hitsAt(rotated, insideRotated)).toBe(true);
  const outsideRotated: PaneSpot = [400, 150];
  expect(hitsAt(rotated, outsideRotated)).toBe(false);

  const triangle = placeShape(trianglePlugin, TRIANGLE_PRESSES);
  const insideTriangle: PaneSpot = [100, 160];
  expect(hitsAt(triangle, insideTriangle)).toBe(true);
  const outsideTriangle: PaneSpot = [300, 300];
  expect(hitsAt(triangle, outsideTriangle)).toBe(false);
});

test('a circle and an ellipse are hit inside while their background is shown and missed with it hidden', () => {
  const ellipse = placeShape(ellipsePlugin, ELLIPSE_PRESSES);
  expect(hitsAt(ellipse, INSIDE_ELLIPSE)).toBe(true);

  const bareEllipse = placeShape(ellipsePlugin, ELLIPSE_PRESSES, { [SHAPE_BACKGROUND_VISIBLE_KEY]: false });
  expect(hitsAt(bareEllipse, INSIDE_ELLIPSE)).toBe(false);
  expect(hitsAt(bareEllipse, ON_ELLIPSE_OUTLINE)).toBe(true);

  const circle = placeShape(circlePlugin, CIRCLE_PRESSES);
  expect(hitsAt(circle, CIRCLE_CENTRE)).toBe(true);

  const bareCircle = placeShape(circlePlugin, CIRCLE_PRESSES, { [SHAPE_BACKGROUND_VISIBLE_KEY]: false });
  expect(hitsAt(bareCircle, CIRCLE_CENTRE)).toBe(false);
  expect(hitsAt(bareCircle, CIRCLE_EDGE)).toBe(true);
});

test('the circle centre handle moves both of its anchors by the same bars and the same price', () => {
  const placed = placeShape(circlePlugin, CIRCLE_PRESSES);
  const anchorsBefore = exportedAnchors(placed.tool);

  dragHandle(placed, CIRCLE_CENTRE, CIRCLE_CENTRE_DRAG_TARGET);
  const anchorsAfter = exportedAnchors(placed.tool);

  expect(changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.timeMs)).toEqual([0, 1]);
  const barsMovedMs = draggedTimeMs(CIRCLE_CENTRE, CIRCLE_CENTRE_DRAG_TARGET);
  expect(anchorsAfter[0].timeMs - anchorsBefore[0].timeMs).toBe(barsMovedMs);
  expect(anchorsAfter[1].timeMs - anchorsBefore[1].timeMs).toBe(barsMovedMs);
  // Both anchors sat on the centre's own price and moved by the same price, so they still agree on it.
  expect(anchorsAfter[0].price).toBe(anchorsAfter[1].price);
  expect(anchorsAfter[0].price).not.toBe(anchorsBefore[0].price);
});

test('dragging the second end of an arc keeps the height its bulge stands above the chord', () => {
  const placed = placeShape(arcPlugin, ARC_PRESSES);
  const anchorsBefore = exportedAnchors(placed.tool);

  dragHandle(placed, ARC_CHORD_END_HANDLE, ARC_CHORD_END_DRAG_TARGET);
  const anchorsAfter = exportedAnchors(placed.tool);

  // The chord stayed on its own price, so its second end moved two bars back and the bulge followed by one.
  const barsMovedMs = draggedTimeMs(ARC_CHORD_END_HANDLE, ARC_CHORD_END_DRAG_TARGET);
  expect(anchorsAfter[1].timeMs - anchorsBefore[1].timeMs).toBe(barsMovedMs);
  expect(anchorsAfter[2].timeMs - anchorsBefore[2].timeMs).toBe(barsMovedMs / 2);
  // The chord and the bulge kept their prices, so the bulge still stands as high above the chord as it did.
  expect(anchorsAfter[0].price).toBe(anchorsBefore[0].price);
  expect(anchorsAfter[1].price).toBe(anchorsBefore[1].price);
  expect(anchorsAfter[2].price).toBe(anchorsBefore[2].price);
  expect(hitsAt(placed, ARC_TOP_AFTER_DRAG)).toBe(true);
});

test('two presses commit the anchors a curve and a double curve add to them', () => {
  for (const { plugin, anchorCount } of CURVE_ANCHOR_COUNTS) {
    const placed = placeShape(plugin, CURVE_PRESSES);
    expect(exportedAnchors(placed.tool)).toHaveLength(anchorCount);
  }
});

test('dragging the point a curve adds moves that anchor alone', () => {
  const placed = placeShape(curvePlugin, CURVE_PRESSES);
  const anchorsBefore = exportedAnchors(placed.tool);

  dragHandle(placed, CURVE_BEND_HANDLE, CURVE_BEND_DRAG_TARGET);
  const anchorsAfter = exportedAnchors(placed.tool);

  expect(changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.timeMs)).toEqual([2]);
  expect(changedAnchorIndexes(anchorsBefore, anchorsAfter, (anchor) => anchor.price)).toEqual([2]);
  const barsMovedMs = draggedTimeMs(CURVE_BEND_HANDLE, CURVE_BEND_DRAG_TARGET);
  expect(anchorsAfter[2].timeMs - anchorsBefore[2].timeMs).toBe(barsMovedMs);
});

test('a curve is hit inside while its background is shown and missed with it hidden', () => {
  const hidden = placeShape(curvePlugin, CURVE_PRESSES, { [SHAPE_BACKGROUND_VISIBLE_KEY]: false });
  expect(hitsAt(hidden, INSIDE_CURVE)).toBe(false);

  const shown = placeShape(curvePlugin, CURVE_PRESSES);
  expect(hitsAt(shown, INSIDE_CURVE)).toBe(true);
});

test('a curve placed right to left is hit on the extension its Extend switch names and not without it', () => {
  const extended = placeShape(curvePlugin, RIGHT_TO_LEFT_CURVE_PRESSES, { [EXTEND_LEFT_INPUT_ID]: true });
  expect(hitsAt(extended, ON_LEFT_EXTENSION)).toBe(true);

  const plain = placeShape(curvePlugin, RIGHT_TO_LEFT_CURVE_PRESSES);
  expect(hitsAt(plain, ON_LEFT_EXTENSION)).toBe(false);
});

test('a placement the completion hook refuses commits no drawing', () => {
  const RefusedCurveTool = pointDrawingToolOf({
    toolId: 'refusedCurve',
    pointCount: 2,
    anchorKind: 'timePrice',
    rules: {
      inputs: [],
      styles: [],
      points: { min: 3, max: 3, anchor: 'timePrice', timeCoordinate: 'bar' },
    },
    paint: () => {},
    hitTest: () => false,
    completeAnchors: () => null,
  });
  const tool = new RefusedCurveTool(createPreviewToolHost());

  for (const [x, y] of CURVE_PRESSES) {
    clickPane(tool, x, y);
  }

  expect(drawingsOf(tool).drawingIds()).toEqual([]);
});
