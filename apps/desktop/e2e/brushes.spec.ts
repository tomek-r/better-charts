import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import {
  BRUSH_BACKGROUND_STYLE_ID,
  brushPlugin,
  hitsBrushStroke,
  paintBrush,
} from '../src/features/tools/brushes/brushPlugin';
import { highlighterPlugin, hitsHighlighterStroke } from '../src/features/tools/brushes/highlighterPlugin';
import {
  STROKE_COLOR_STYLE_ID,
  STROKE_WIDTH_INPUT_ID,
  strokeEndHandles,
  type BrushDrawing,
} from '../src/features/tools/brushes/strokePlugin';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { anchorFromPointer, timePriceOf, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { LEFT_END_INPUT_ID, RIGHT_END_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import type { PaneSpot } from './helpers/multiPointPlacement';

/**
 * The Brush and the Highlighter: the colour, width, background and ends their records start with, the width a
 * press selects their strokes within, the fill a press lands on only while that is on, the marks a drag moves the
 * whole stroke by, and the arrowhead a Brush's End choice adds. Pure Node, no browser: the settings, the hits,
 * the marks and what a paint draws on a recording canvas are read straight off the plugins.
 */

/** The colour a Brush starts in. */
const BRUSH_START_COLOR = '#00bcd4';

/** The colour a Highlighter lays down at its own opacity. */
const HIGHLIGHTER_START_COLOR = '#f23645';

/** The alpha, as a whole percent, a Highlighter lays its colour down at. */
const HIGHLIGHTER_OPACITY_PERCENT = 20;

/** The alpha, as a whole percent, a Brush's background starts at. */
const BRUSH_BACKGROUND_OPACITY_PERCENT = 20;

/** The widths a Highlighter offers, in pane CSS px. */
const HIGHLIGHTER_WIDTHS: readonly number[] = [8, 12, 20, 32, 48, 64, 80, 96];

/** The width a Highlighter starts at, in pane CSS px. */
const HIGHLIGHTER_WIDTH = 20;

/** The width a Brush starts at, in pane CSS px. */
const BRUSH_WIDTH = 2;

/** A stroke straight across the pane, a press to be measured against its line. */
const STRAIGHT_STROKE: readonly PanePoint[] = [
  { x: 0, y: 50 },
  { x: 100, y: 50 },
];

/** A stroke that closes a hundred-pixel box, whose inside a Brush's background fills while it is on. */
const CLOSED_STROKE: readonly PanePoint[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
  { x: 0, y: 0 },
];

/** A stroke of three points, so either of its ends has a point behind it for an arrowhead to point away from. */
const BENT_STROKE: readonly PanePoint[] = [
  { x: 0, y: 50 },
  { x: 50, y: 60 },
  { x: 100, y: 50 },
];

/** The pane spots the stroke a mark drags is drawn across, and the spot the mark is dragged to. */
const STROKE_SPOTS: readonly PaneSpot[] = [
  [20, 100],
  [40, 100],
  [60, 100],
];
const DRAGGED_SPOT: PaneSpot = [60, 140];

/** A canvas that counts the fills and the strokes one paint draws, and takes every other call in silence. */
interface RecordingCanvas {
  readonly context: CanvasRenderingContext2D;
  fills(): number;
  strokes(): number;
}

/** A width row as a case reads it: the width it starts at and the widths it offers beside that one. */
interface WidthRow {
  readonly start: number;
  readonly widths: readonly number[];
}

/** One style row a tool carries, read for the kind and the defaults it declares. */
type StyleRow = NonNullable<ChartToolPlugin['styles']>[number];

/** One input row a tool offers, read for the kind and the choices it declares. */
type InputRow = NonNullable<ChartToolPlugin['inputs']>[number];

/** The style rows a tool carries, which are none at all for a tool that declares no Style tab. */
function styleRowsOf(plugin: ChartToolPlugin): readonly StyleRow[] {
  return plugin.styles ?? [];
}

/** The input rows a tool offers, which are none at all for a tool that declares no Inputs tab. */
function inputRowsOf(plugin: ChartToolPlugin): readonly InputRow[] {
  return plugin.inputs ?? [];
}

/** The canvas a paint is recorded on: only the calls a brush paint makes are answered at all. */
function recordingCanvas(): RecordingCanvas {
  let fills = 0;
  let strokes = 0;
  const draw = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineJoin: 'miter',
    lineCap: 'butt',
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    closePath: () => undefined,
    setLineDash: () => undefined,
    fill: () => {
      fills += 1;
    },
    stroke: () => {
      strokes += 1;
    },
  };
  // The paint reads a canvas context and draws on nothing else, so the recording double stands in for one.
  return { context: draw as unknown as CanvasRenderingContext2D, fills: () => fills, strokes: () => strokes };
}

/** The paint target a brush reads: the recording canvas as its context, which is all a brush paint touches. */
function paintTargetOf(canvas: RecordingCanvas): ChartDrawingPaintTarget {
  return { context: canvas.context } as unknown as ChartDrawingPaintTarget;
}

/** The style row a tool stores under one id, which must be the row that id names. */
function styleRowOf(plugin: ChartToolPlugin, styleId: string): StyleRow {
  const row = styleRowsOf(plugin).find((style) => style.id === styleId);
  if (row === undefined) {
    throw new Error(`the tool declares no style row named ${styleId}`);
  }
  return row;
}

/** The defaults of the colour row a tool stores under a style id, which must be a colour row. */
function colorRowDefaults(
  plugin: ChartToolPlugin,
  styleId: string,
): { readonly visible?: boolean; readonly color: string } {
  const row = styleRowOf(plugin, styleId);
  if (row.kind !== 'color') {
    throw new Error(`the style row ${styleId} is no colour row to read`);
  }
  return row.defaults;
}

/** The input row a tool offers under an id, which must be the row that id names. */
function inputRowOf(plugin: ChartToolPlugin, inputId: string): InputRow {
  const row = inputRowsOf(plugin).find((input) => input.id === inputId);
  if (row === undefined) {
    throw new Error(`the tool declares no input named ${inputId}`);
  }
  return row;
}

/** The width row of a brush tool: the width a stroke starts at, with the widths offered beside it. */
function widthRowOf(plugin: ChartToolPlugin): WidthRow {
  const row = inputRowOf(plugin, STROKE_WIDTH_INPUT_ID);
  if (row.kind !== 'int' || row.options === undefined) {
    throw new Error('the tool declares no width row to read');
  }
  return { start: row.defaultValue, widths: row.options.map((option) => option.value) };
}

/** The value a choice row starts at. */
function chosenDefaultOf(input: InputRow): string {
  if (input.kind !== 'enum') {
    throw new Error(`the row ${input.id} offers no choice to read`);
  }
  return input.defaultValue;
}

/** The values a choice row offers to pick from. */
function offeredChoicesOf(input: InputRow): readonly string[] {
  if (input.kind !== 'enum' || input.options === undefined) {
    throw new Error(`the row ${input.id} offers no choice to read`);
  }
  return input.options.map((option) => option.value);
}

/** The end choices a tool's Start and End rows begin at, in that order. */
function endDefaultsOf(plugin: ChartToolPlugin): readonly string[] {
  return [LEFT_END_INPUT_ID, RIGHT_END_INPUT_ID].map((inputId) => chosenDefaultOf(inputRowOf(plugin, inputId)));
}

/** One stroke as a brush's ink reads it: the pane points under test and the settings it paints with. */
function brushDrawingOf(settings: SettingValues, points: readonly PanePoint[]): BrushDrawing {
  return { context: drawingContextOf(createPreviewToolHost(), settings), points };
}

/** The context a brush paints and hits a stroke with, on the pane the preview host maps. */
function drawingContextOf(
  host: ChartToolHost,
  settings: SettingValues,
  anchors: readonly GeometricAnchor[] = [],
): GeometricDrawingContext {
  return { host, drawingId: null, anchors, settings, selected: false, isPreview: false };
}

/** A Brush's settings with its background off, which is where its record starts, plus what one case adds. */
function brushSettings(overrides: SettingValues = {}): SettingValues {
  return { [settingStyleKey(BRUSH_BACKGROUND_STYLE_ID, 'visible')]: false, ...overrides };
}

/** A Highlighter's settings at one of the widths its row offers, which is all its record holds. */
function highlighterSettings(width: number): SettingValues {
  return { [STROKE_WIDTH_INPUT_ID]: width };
}

/** An anchor the preview host places at one pane spot, which is what a press there resolves to. */
function anchorAtSpot(host: ChartToolHost, [x, y]: PaneSpot): GeometricAnchor {
  const anchor = anchorFromPointer(host, x, y, 'timePrice');
  if (anchor === null) {
    throw new Error(`the preview host places no anchor at ${x}, ${y}`);
  }
  return anchor;
}

/** The prices a stroke's anchors hold, in the order they were drawn. */
function pricesOf(anchors: readonly GeometricAnchor[]): readonly number[] {
  return anchors.map((anchor) => timePriceOf(anchor)?.price ?? Number.NaN);
}

test('the Brush starts in its own colour at two pixels, with its background off and both ends Normal', () => {
  expect(brushPlugin.id).toBe('brush');
  expect(colorRowDefaults(brushPlugin, STROKE_COLOR_STYLE_ID).color).toBe(BRUSH_START_COLOR);
  expect(widthRowOf(brushPlugin).start).toBe(BRUSH_WIDTH);
  expect(colorRowDefaults(brushPlugin, BRUSH_BACKGROUND_STYLE_ID)).toEqual({
    visible: false,
    color: withOpacityPercent(BRUSH_START_COLOR, BRUSH_BACKGROUND_OPACITY_PERCENT),
  });
  expect(endDefaultsOf(brushPlugin)).toEqual(['normal', 'normal']);
  expect(offeredChoicesOf(inputRowOf(brushPlugin, RIGHT_END_INPUT_ID)).slice().sort()).toEqual(['arrow', 'normal']);
  // A pen that is always solid offers no dash to choose, so it carries no line row at all.
  expect(styleRowsOf(brushPlugin).some((row) => row.kind === 'line')).toBe(false);
});

test('the Highlighter starts at a fifth of its colour and twenty pixels wide, with no ends and no background', () => {
  expect(highlighterPlugin.id).toBe('highlighter');
  expect(colorRowDefaults(highlighterPlugin, STROKE_COLOR_STYLE_ID).color).toBe(
    withOpacityPercent(HIGHLIGHTER_START_COLOR, HIGHLIGHTER_OPACITY_PERCENT),
  );
  expect(widthRowOf(highlighterPlugin).start).toBe(HIGHLIGHTER_WIDTH);
  // Its stroke has no ends to choose and no area to fill, so the colour is all its styles and ends are no input.
  expect(styleRowsOf(highlighterPlugin)).toHaveLength(1);
  expect(inputRowsOf(highlighterPlugin).some((input) => input.kind === 'enum')).toBe(false);
});

test('the Highlighter offers its width out of the eight steps from eight to ninety-six pixels', () => {
  expect(widthRowOf(highlighterPlugin)).toEqual({ start: HIGHLIGHTER_WIDTH, widths: HIGHLIGHTER_WIDTHS });
  expect(widthRowOf(brushPlugin).widths).toContain(BRUSH_WIDTH);
});

test('a press selects a Highlighter as far from its stroke as half the width it paints at', () => {
  // Half of the widest pen reaches forty-eight pixels, so a press forty pixels off the stroke lands inside a
  // wide Highlighter's band and well outside the tolerance every drawing is hit within.
  expect(hitsHighlighterStroke(50, 90, STRAIGHT_STROKE, highlighterSettings(8))).toBe(false);
  expect(hitsHighlighterStroke(50, 90, STRAIGHT_STROKE, highlighterSettings(96))).toBe(true);
  expect(hitsHighlighterStroke(50, 110, STRAIGHT_STROKE, highlighterSettings(96))).toBe(false);
});

test('a press inside the area a Brush encloses selects it only while its background is on', () => {
  const backgroundOn = brushSettings({ [settingStyleKey(BRUSH_BACKGROUND_STYLE_ID, 'visible')]: true });
  expect(hitsBrushStroke(50, 50, CLOSED_STROKE, brushSettings())).toBe(false);
  expect(hitsBrushStroke(50, 50, CLOSED_STROKE, backgroundOn)).toBe(true);
  expect(hitsBrushStroke(0, 0, CLOSED_STROKE, brushSettings())).toBe(true);
  expect(hitsBrushStroke(200, 200, CLOSED_STROKE, backgroundOn)).toBe(false);
});

test("dragging the mark on a stroke's last point moves the whole stroke with it", () => {
  const host = createPreviewToolHost();
  const anchors = STROKE_SPOTS.map((spot) => anchorAtSpot(host, spot));
  const handles = strokeEndHandles(drawingContextOf(host, brushSettings(), anchors));
  expect(handles.map((handle) => handle.id)).toEqual(['strokeStart', 'strokeEnd']);

  const target = anchorAtSpot(host, DRAGGED_SPOT);
  const moved = handles[handles.length - 1].onDrag(anchors, target, host.barSeries);
  const before = pricesOf(anchors);
  const travel = (timePriceOf(target)?.price ?? Number.NaN) - before[before.length - 1];
  expect(travel).not.toBe(0);
  expect(pricesOf(moved)).toEqual(before.map((price) => price + travel));
});

test('a Brush whose End choice is Arrow fills one arrowhead, and none while both ends are Normal', () => {
  const normal = recordingCanvas();
  paintBrush(paintTargetOf(normal), brushDrawingOf(brushSettings(), BENT_STROKE));
  expect(normal.strokes()).toBe(1);
  expect(normal.fills()).toBe(0);

  const arrowed = recordingCanvas();
  paintBrush(paintTargetOf(arrowed), brushDrawingOf(brushSettings({ [RIGHT_END_INPUT_ID]: 'arrow' }), BENT_STROKE));
  expect(arrowed.strokes()).toBe(1);
  expect(arrowed.fills()).toBe(1);
});
