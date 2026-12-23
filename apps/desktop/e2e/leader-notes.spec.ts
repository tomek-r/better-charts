import { expect, test } from '@playwright/test';
import { formatPointPrice } from '../src/features/chart/engine/drawings/drawingRecord';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type {
  ChartDrawTarget,
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
} from '../src/features/chart/engine/tools/toolContract';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readFillStyle, readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import {
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../src/features/tools/lines/lineSettings';
import { leaderLabelBoxAt, leaderLabelSideOf, leaderSnappedPointOf } from '../src/features/tools/notes/leaderNote';
import { notePlugin } from '../src/features/tools/notes/notePlugin';
import { priceNotePlugin } from '../src/features/tools/notes/priceNotePlugin';
import { TEXT_LINE_HEIGHT } from '../src/features/tools/notes/textBlock';
import { TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from '../src/features/tools/notes/textNoteSettings';
import { palette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { TEXT_CHAR_WIDTH_PX, withMeasuringDocument } from './helpers/measuringDocument';
import {
  clickPane,
  drawingsOf,
  exportedRecordOf,
  inputIdsOf,
  soleDrawingId,
  type PaneSpot,
} from './helpers/onePointTool';

/**
 * The Note tool: the side its label stands on from the direction its line leaves its point in, the box the
 * label covers on that side, the eight directions Shift snaps the line to at the length it holds, the Inputs
 * and Style rows a Note declares with the values it starts in, and the drags, preview and editor a placed
 * note answers. The Price note tool reads the same way: the rows it declares, the price its label writes as
 * its points move, and the texts it paints with its label, along its line and on the price axis. Pure Node,
 * no browser: every case calls the leader's own geometry, reads the plugin's rows or drives a note on a
 * preview host.
 */

/** The pane point a label is measured from, and the width and height its text lays out to, in pane CSS px. */
const LABEL_POINT: PanePoint = { x: 100, y: 100 };
const LABEL_WIDTH_PX = 60;
const LABEL_HEIGHT_PX = 20;

/** How far from a label's point, on either axis, a case stands the label, in pane CSS px. */
const LABEL_REACH_PX = 50;

/** Where a box of the label's size stands centred on its point, in pane CSS px. */
const CENTRED_X_PX = LABEL_POINT.x - LABEL_WIDTH_PX / 2;
const CENTRED_Y_PX = LABEL_POINT.y - LABEL_HEIGHT_PX / 2;

/** The measure a label's text lays out to: the box the label covers reads only its width and its height. */
type LabelTextMeasure = Parameters<typeof leaderLabelBoxAt>[1];
const LABEL_MEASURE = { width: LABEL_WIDTH_PX, height: LABEL_HEIGHT_PX } as unknown as LabelTextMeasure;

/** The point a leader's line leaves from while Shift is held, in pane CSS px, and the length it keeps. */
const LINE_POINT: PanePoint = { x: 200, y: 200 };
const LINE_LENGTH_PX = 40;

/** The eight directions Shift snaps a leader's line to, in screen degrees, counting up as negative y. */
const SNAP_DIRECTIONS_DEGREES: readonly number[] = [0, 45, 90, 135, 180, 225, 270, 315];

/** How far off a snap direction a case holds the pointer, and how far a nearly level line reaches and rises. */
const OFF_SNAP_DEGREES = 8;
const NEARLY_LEVEL_REACH_PX = 30;
const NEARLY_LEVEL_RISE_PX = 4;

/** How many radians one degree is, which turns a screen angle into the sine and cosine of a point. */
const RADIANS_PER_DEGREE = Math.PI / 180;

/** The Style tab row of the line joining a note's point to its label, which the Note tool keeps to itself. */
const NOTE_LINE_STYLE_ID = 'line';

/** The Style tab rows a Note declares, in the order its dialog lists them. */
const NOTE_STYLE_IDS: readonly string[] = [
  NOTE_LINE_STYLE_ID,
  TEXT_NOTE_BACKGROUND_STYLE_ID,
  TEXT_NOTE_BORDER_STYLE_ID,
];

/** The Inputs tab rows a Note declares: its text, its colour, its size and whether it is bold or italic. */
const NOTE_INPUT_IDS: readonly string[] = [
  TEXT_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_BOLD_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
];

/** The text size a Note starts at, and the width of the line that joins its point to its label. */
const NOTE_FONT_SIZE_PX = 14;
const NOTE_LINE_WIDTH_PX = 1;

/** The pane spot a note's point stands on and the spot its label stands on, on whole bar slots. */
const NOTE_POINT_SPOT: PaneSpot = [100, 200];
const NOTE_LABEL_SPOT: PaneSpot = [200, 200];

/** The pane spot a note's label stands on when it stands above its point, in pane CSS px. */
const NOTE_LABEL_ABOVE_SPOT: PaneSpot = [100, 100];

/** The pane spot a label is placed at while Shift is held, just above its point's level, in pane CSS px. */
const NEARLY_LEVEL_LABEL_SPOT: PaneSpot = [200, 190];

/** The middle of the line joining a note's point to its label, in pane CSS px. */
const LINE_MIDDLE_SPOT: PaneSpot = [
  (NOTE_POINT_SPOT[0] + NOTE_LABEL_SPOT[0]) / 2,
  (NOTE_POINT_SPOT[1] + NOTE_LABEL_SPOT[1]) / 2,
];

/** The travel a case drags a pressed note by, on whole bar slots, in pane CSS px. */
const DRAG_TRAVEL: PaneSpot = [40, 60];

/** How far into a label's box from the edge its point holds a case presses, in pane CSS px. */
const LABEL_PRESS_INSET_PX = 20;

/**
 * How far above its point a case presses a label standing above it, in pane CSS px. A label standing above its
 * point covers the box that rises from that point, and a press within a handle's reach of the point takes the
 * handle instead of the label, so the press stands well clear of it.
 */
const ABOVE_LABEL_PRESS_RISE_PX = 15;

/** The spot a case presses inside a label standing right of its point, and inside one standing above it. */
const LABEL_INSIDE_SPOT: PaneSpot = [NOTE_LABEL_SPOT[0] + LABEL_PRESS_INSET_PX, NOTE_LABEL_SPOT[1]];
const ABOVE_LABEL_INSIDE_SPOT: PaneSpot = [
  NOTE_LABEL_ABOVE_SPOT[0],
  NOTE_LABEL_ABOVE_SPOT[1] - ABOVE_LABEL_PRESS_RISE_PX,
];

/** The press phase a press on a drawing already made edits it in, and the phase that ends a press. */
const EDIT_EXISTING_PHASE = 'editExistingDrawing';
const RELEASED_PHASE = 'released';

/** The text an empty note's label shows, and the padding its box adds around it, in pane CSS px. */
const NOTE_PLACEHOLDER_TEXT = 'Add text';
const LABEL_PADDING_PX = 16;

/** The width an empty note's label covers, read at the width every character measures. */
const PLACEHOLDER_LABEL_WIDTH_PX = NOTE_PLACEHOLDER_TEXT.length * TEXT_CHAR_WIDTH_PX + LABEL_PADDING_PX;

/** How far off the edge of a label box a case probes it, inside it and past it, in pane CSS px. */
const HIT_PROBE_INSET_PX = 1;

/** How the preview host lays its pane out: its height, the pane px a bar slot spans and the time it holds. */
const PANE_HEIGHT_PX = 400;
const BAR_SPACING_PX = 20;
const SECONDS_PER_BAR = 60;
const FIRST_BAR_SECONDS = 1020;
const MS_PER_SECOND = 1000;

/** The travel that carries a note's label past the whole of its own box, on whole bar slots. */
const LABEL_OVERSHOOT_TRAVEL: PaneSpot = [
  wholeBarsAtLeast(PLACEHOLDER_LABEL_WIDTH_PX + BAR_SPACING_PX),
  wholeBarsAtLeast(TEXT_LINE_HEIGHT + BAR_SPACING_PX),
];

/** The fraction of its box the editor origin holds for a label right of its point and one above it. */
const LABEL_ORIGIN = { x: 0, y: 0.5 };
const ABOVE_LABEL_ORIGIN = { x: 0.5, y: 1 };

/** The dot the Note icon paints at the lower left of its frame: where it stands and how far it reaches. */
const ICON_DOT_X = 5.5;
const ICON_DOT_Y = 20.5;
const ICON_DOT_RADIUS = 1.6;

/** The label box the Note icon paints across its frame: where it starts and the size it covers. */
const ICON_BOX_X = 8.5;
const ICON_BOX_Y = 5;
const ICON_BOX_WIDTH = 14.5;
const ICON_BOX_HEIGHT = 9;
const ICON_BOX_RADIUS = 1.5;

/** The line the Note icon paints from the middle of its dot to the lower left corner of its label box. */
const ICON_LINE_PATH = `M ${ICON_DOT_X} ${ICON_DOT_Y} L ${ICON_BOX_X} ${ICON_BOX_Y + ICON_BOX_HEIGHT}`;

/** The digits a case sets its preview host to write the prices a price note's label shows with. */
const PRICE_PRECISION = 5;

/** The colour a price note starts its own text, its line and its label's box in. */
const PRICE_NOTE_START_COLOR = palette.selection;

/** The size a price note starts its own text at, and the colour and size it starts its label in. */
const PRICE_NOTE_OWN_TEXT_SIZE_PX = 14;
const PRICE_NOTE_LABEL_TEXT_COLOR = palette.textBright;
const PRICE_NOTE_LABEL_SIZE_PX = 12;

/** The width a price note starts the line joining its point to its label at, in pane CSS px. */
const PRICE_NOTE_LINE_WIDTH_PX = 1;

/** The pane rectangle the price axis runs beside, in pane CSS px, which the tags a price note paints read. */
const PRICE_AXIS_WIDTH_PX = 600;
const PRICE_AXIS_RECT = { x: 0, y: 0, width: PRICE_AXIS_WIDTH_PX, height: PANE_HEIGHT_PX };

/** The pane layer a price note tags the price of its first point on: the price axis, under the overlays. */
const PRICE_AXIS_LAYER = { surface: 'priceAxis', depth: 'belowTradingOverlays' };

/** The ids of the Inputs tab rows a price note adds for its label's text colour and size. */
const PRICE_NOTE_LABEL_TEXT_COLOR_INPUT_ID = 'labelTextColor';
const PRICE_NOTE_LABEL_SIZE_INPUT_ID = 'labelSize';

/** The rows a price note adds for its label, which its dialog lists after the text rows a note shares. */
const PRICE_NOTE_LABEL_INPUT_IDS: readonly string[] = [
  PRICE_NOTE_LABEL_TEXT_COLOR_INPUT_ID,
  PRICE_NOTE_LABEL_SIZE_INPUT_ID,
];

/** The text a case gives a price note's own text row, which the note paints along the line of its points. */
const PRICE_NOTE_OWN_TEXT = 'entry';

/** How far above its point a case drags the first point's handle, which raises the price it stands for. */
const POINT_RISE_PX = 2 * BAR_SPACING_PX;
const RAISED_POINT_SPOT: PaneSpot = [NOTE_POINT_SPOT[0], NOTE_POINT_SPOT[1] - POINT_RISE_PX];

/** The spot a case stands a price note's label on, one slot right of its point and one slot up. */
const DIAGONAL_LABEL_SPOT: PaneSpot = [NOTE_POINT_SPOT[0] + BAR_SPACING_PX, NOTE_POINT_SPOT[1] - BAR_SPACING_PX];

/** The slope the line from the point to that label follows, in degrees, and how many a quarter turn holds. */
const DIAGONAL_LINE_DEGREES = 45;
const QUARTER_TURN_DEGREES = 90;

/** The pane point one screen angle and one length from a fixed point, counting up as negative y. */
function pointAt(fixed: PanePoint, degrees: number, length: number): PanePoint {
  const radians = degrees * RADIANS_PER_DEGREE;
  return { x: fixed.x + Math.cos(radians) * length, y: fixed.y - Math.sin(radians) * length };
}

/** The label point a case stands `dx` right and `dy` down of the label's own point, in pane CSS px. */
function labelPointOf(dx: number, dy: number): PanePoint {
  return { x: LABEL_POINT.x + dx, y: LABEL_POINT.y + dy };
}

/** The box a label covers with its corner at (x, y), sized by the width and height its text lays out to. */
const sizedLabelBoxAt = (x: number, y: number) => ({ x, y, width: LABEL_WIDTH_PX, height: LABEL_HEIGHT_PX });

/** The preview host a case drives a note on: its pane, its Shift key and the editor it asks for text. */
type PreviewHost = ReturnType<typeof createPreviewToolHost>;

/** The tool a case presses, in the shape the one-point helpers read it. */
type NoteTool = Parameters<typeof clickPane>[0];

/** The plugin a case builds its tool from: the Note, or the Price note whose label writes prices. */
type NotePlugin = typeof notePlugin | typeof priceNotePlugin;

/** The tool a note plugin builds on a preview host, which every case presses and reads. */
function noteToolOn(plugin: NotePlugin, host: PreviewHost): NoteTool {
  return new plugin.toolClass(host);
}

/** A preview host that records every text edit the note asks the app's editor for. */
function recordingHost(requests: ChartDrawingTextEditRequest[]): PreviewHost {
  return {
    ...createPreviewToolHost(),
    requestTextEdit: (request) => {
      requests.push(request);
    },
  };
}

/** Places a note with its point at `point` and its label at `label`, and returns the drawing it made. */
function placeNote(tool: NoteTool, point: PaneSpot, label: PaneSpot): string {
  clickPane(tool, point);
  clickPane(tool, label);
  return soleDrawingId(tool);
}

/** Places a note and selects it, so a press on it edits it rather than placing another point. */
function placeSelectedNote(tool: NoteTool, point: PaneSpot, label: PaneSpot): string {
  const id = placeNote(tool, point, label);
  drawingsOf(tool).select(id);
  return id;
}

/**
 * A note placed and selected on a host that records the editor requests made of it. Placing a note may ask
 * for the editor itself, so the requests a case reads start empty.
 */
function recordingNoteOn(
  plugin: NotePlugin,
  point: PaneSpot,
  label: PaneSpot,
): { tool: NoteTool; requests: ChartDrawingTextEditRequest[] } {
  const requests: ChartDrawingTextEditRequest[] = [];
  const tool = noteToolOn(plugin, recordingHost(requests));
  placeSelectedNote(tool, point, label);
  requests.length = 0;
  return { tool, requests };
}

/** Presses a selected note at `from`, drags the pointer to `to` and releases it there. */
function dragNote(tool: NoteTool, from: PaneSpot, to: PaneSpot): void {
  tool.pointerDown?.(...from, EDIT_EXISTING_PHASE);
  tool.pointerMove?.(...to);
  tool.pointerUp?.(RELEASED_PHASE);
}

/** Presses a selected note at `spot` and releases it there without moving, which asks for its editor. */
function stillPressNote(tool: NoteTool, spot: PaneSpot): void {
  dragNote(tool, spot, spot);
}

/** The spot a travel of `travel` reaches from `spot`, in pane CSS px. */
function addSpots(spot: PaneSpot, travel: PaneSpot): PaneSpot {
  return [spot[0] + travel[0], spot[1] + travel[1]];
}

/** The nearest bar slot at or past a distance, in pane CSS px. */
function wholeBarsAtLeast(distancePx: number): number {
  return Math.ceil(distancePx / BAR_SPACING_PX) * BAR_SPACING_PX;
}

/** The time a pane x stands for on the preview host. */
function timeMsAtX(x: number): number {
  return (FIRST_BAR_SECONDS + (x / BAR_SPACING_PX) * SECONDS_PER_BAR) * MS_PER_SECOND;
}

/** The price a pane y stands for on the preview host. */
function priceAtY(y: number): number {
  return PANE_HEIGHT_PX - y;
}

/** The pane y the preview host's price axis puts a price at, in pane CSS px, the mirror of priceAtY. */
function priceAxisYOf(price: number): number {
  return PANE_HEIGHT_PX - price;
}

/** Checks the note a tool exports holds a point on each of `spots`, in the order it holds them. */
function expectNotePointsAt(tool: NoteTool, spots: readonly PaneSpot[]): void {
  const { points } = exportedRecordOf(tool);
  expect(points).toHaveLength(spots.length);
  expect(points.map((point) => point.timeMs)).toEqual(spots.map(([x]) => timeMsAtX(x)));
  expect(points.map((point) => Number(point.price))).toEqual(spots.map(([, y]) => priceAtY(y)));
}

/** One shape an icon paints: the tag it paints and the attributes it paints it with. */
interface IconShape {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

/** One element of an icon's node: the tag it paints, or a fragment whose children it draws through. */
interface IconElement {
  readonly type: unknown;
  readonly props?: Readonly<Record<string, unknown>>;
}

/** Whether a value is one element an icon's node holds, rather than a string it paints beside them. */
function isIconElement(value: unknown): value is IconElement {
  return typeof value === 'object' && value !== null && 'type' in value;
}

/** The shapes an icon paints, in the order its frame draws them, with the fragment they sit in flattened. */
function iconShapesIn(node: unknown): IconShape[] {
  if (!isIconElement(node)) {
    return [];
  }
  if (typeof node.type === 'string') {
    return [{ tag: node.type, attributes: node.props ?? {} }];
  }
  const children = node.props?.children;
  return (Array.isArray(children) ? children : [children]).flatMap(iconShapesIn);
}

/** The shape an icon paints with `tag`, which its frame paints once. */
function iconShapeOf(icon: { readonly node: unknown }, tag: string): IconShape {
  const shape = iconShapesIn(icon.node).find((candidate) => candidate.tag === tag);
  if (shape === undefined) {
    throw new Error(`an icon paints no ${tag} shape`);
  }
  return shape;
}

/** The number a shape paints one of its attributes with, in the icon frame's own units. */
function iconNumberAt(shape: IconShape, name: string): number {
  return Number(shape.attributes[name]);
}

/** One text a canvas was asked to paint, and the turn the frame painting it was turned by, in radians. */
interface PaintedText {
  readonly text: string;
  readonly angle: number;
}

/** A canvas context that records the texts painted into it, standing in for the pane's own canvas. */
interface RecordingCanvas {
  readonly context: unknown;
  readonly paintedTexts: PaintedText[];
}

/**
 * A canvas context that records every text painted into it and the turn the frame painting it is turned by,
 * answering the rest of the canvas surface with calls that paint nothing.
 */
function recordingCanvas(): RecordingCanvas {
  const paintedTexts: PaintedText[] = [];
  const savedTurns: number[] = [];
  let turn = 0;
  const recorded: Record<string, unknown> = {
    fillText: (text: string) => {
      paintedTexts.push({ text, angle: turn });
    },
    save: () => {
      savedTurns.push(turn);
    },
    restore: () => {
      turn = savedTurns.pop() ?? turn;
    },
    rotate: (radians: number) => {
      turn += radians;
    },
    setTransform: (a: number, b: number) => {
      turn = Math.atan2(b, a);
    },
    measureText: (text: string) => ({ width: text.length * TEXT_CHAR_WIDTH_PX }),
  };
  const paintNothing = (): void => undefined;
  const context = new Proxy(recorded, {
    get: (known, name) => (typeof name === 'string' && name in known ? known[name] : paintNothing),
  });
  return { context, paintedTexts };
}

/** The text a price note's label writes for a point standing at `spot`, in the host's digits. */
function writtenPriceOf(spot: PaneSpot): string {
  return formatPointPrice(priceAtY(spot[1]), PRICE_PRECISION);
}

/** A preview host that writes prices with the pane's digits, so a case reads a price in its own digits. */
function pricedHost(): PreviewHost {
  const preview = createPreviewToolHost();
  return { ...preview, barSeries: { ...preview.barSeries, pricePrecision: PRICE_PRECISION } };
}

/**
 * A price note placed and selected on a host that writes prices with the pane's digits, so the price its
 * label writes reads in the same digits the cases write beside it.
 */
function pricedNoteOn(point: PaneSpot, label: PaneSpot): NoteTool {
  const tool = noteToolOn(priceNotePlugin, pricedHost());
  placeSelectedNote(tool, point, label);
  return tool;
}

/**
 * The canvas a case paints a placed price note's own frame through. The paint reads the drawing's own
 * anchors and settings, with the note's own text row set to `PRICE_NOTE_OWN_TEXT`.
 */
function paintedCanvasOf(tool: NoteTool): RecordingCanvas {
  const canvas = recordingCanvas();
  const drawingId = soleDrawingId(tool);
  const settings = resolveSettingValues(priceNotePlugin, { [TEXT_INPUT_ID]: PRICE_NOTE_OWN_TEXT });
  drawingsOf(tool).setSettings(drawingId, settings);
  tool.drawDrawing?.({ context: canvas.context } as unknown as ChartDrawingPaintTarget, drawingId);
  return canvas;
}

/** The texts a placed price note paints, each with the turn its frame paints it at. */
function paintedTextsOf(tool: NoteTool): PaintedText[] {
  return paintedCanvasOf(tool).paintedTexts;
}

/** The texts a placed price note paints, without the turns its frame paints them at. */
function writtenTextsOf(tool: NoteTool): string[] {
  return writtenTextsIn(paintedCanvasOf(tool));
}

/**
 * The texts a tool tags on the price axis, read through a canvas that records them. The frame reads the
 * drawings the tool holds, so a case reads only the tags the tool's selection asks for.
 */
function priceAxisTextsOf(tool: NoteTool): string[] {
  const canvas = recordingCanvas();
  tool.draw?.({
    context: canvas.context,
    layer: PRICE_AXIS_LAYER,
    viewport: { chartRect: PRICE_AXIS_RECT, priceToY: priceAxisYOf },
  } as unknown as ChartDrawTarget);
  return writtenTextsIn(canvas);
}

/** The texts a recording canvas was asked to write, in the order the frames writing them wrote them. */
function writtenTextsIn(canvas: RecordingCanvas): string[] {
  return canvas.paintedTexts.map((painted) => painted.text);
}

/** Checks that a placed price note's label writes the price a point standing at `spot` stands for. */
function expectLabelWritesPriceOf(tool: NoteTool, spot: PaneSpot): void {
  expect(writtenTextsOf(tool)).toContain(writtenPriceOf(spot));
}

/** The turn a text is painted at, folded onto the first quarter turn, in degrees. */
function degreesOffLevel(angle: number): number {
  return Math.abs(angle / RADIANS_PER_DEGREE) % QUARTER_TURN_DEGREES;
}

test('a label stands right, left, above or below its point by the direction its line leaves in', () => {
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(LABEL_REACH_PX, 0))).toBe('right');
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(-LABEL_REACH_PX, 0))).toBe('left');
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(0, -LABEL_REACH_PX))).toBe('above');
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(0, LABEL_REACH_PX))).toBe('below');
});

test('two anchors on one spot stand the label on the right', () => {
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(0, 0))).toBe('right');
});

test('a line at exactly 45 degrees takes the horizontal side beside it', () => {
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(LABEL_REACH_PX, -LABEL_REACH_PX))).toBe('right');
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(LABEL_REACH_PX, LABEL_REACH_PX))).toBe('right');
  expect(leaderLabelSideOf(LABEL_POINT, labelPointOf(-LABEL_REACH_PX, -LABEL_REACH_PX))).toBe('left');
});

test('a label box starts at its point on the right, ends there on the left and centres above or below', () => {
  expect(leaderLabelBoxAt(LABEL_POINT, LABEL_MEASURE, 'right')).toEqual(sizedLabelBoxAt(LABEL_POINT.x, CENTRED_Y_PX));
  expect(leaderLabelBoxAt(LABEL_POINT, LABEL_MEASURE, 'left')).toEqual(
    sizedLabelBoxAt(LABEL_POINT.x - LABEL_WIDTH_PX, CENTRED_Y_PX),
  );
  expect(leaderLabelBoxAt(LABEL_POINT, LABEL_MEASURE, 'above')).toEqual(
    sizedLabelBoxAt(CENTRED_X_PX, LABEL_POINT.y - LABEL_HEIGHT_PX),
  );
  expect(leaderLabelBoxAt(LABEL_POINT, LABEL_MEASURE, 'below')).toEqual(sizedLabelBoxAt(CENTRED_X_PX, LABEL_POINT.y));
});

test('Shift snaps a line held just off each of the eight directions to that direction at its length', () => {
  for (const direction of SNAP_DIRECTIONS_DEGREES) {
    const held = pointAt(LINE_POINT, direction + OFF_SNAP_DEGREES, LINE_LENGTH_PX);
    const snapped = leaderSnappedPointOf(LINE_POINT, held);
    const expected = pointAt(LINE_POINT, direction, LINE_LENGTH_PX);
    expect(snapped.x).toBeCloseTo(expected.x, 5);
    expect(snapped.y).toBeCloseTo(expected.y, 5);
  }
});

test('Shift flattens a nearly level line to the level one at the length the pointer holds it at', () => {
  const held = { x: LINE_POINT.x + NEARLY_LEVEL_REACH_PX, y: LINE_POINT.y - NEARLY_LEVEL_RISE_PX };
  const snapped = leaderSnappedPointOf(LINE_POINT, held);
  expect(snapped.x).toBeCloseTo(LINE_POINT.x + Math.hypot(NEARLY_LEVEL_REACH_PX, NEARLY_LEVEL_RISE_PX), 5);
  expect(snapped.y).toBeCloseTo(LINE_POINT.y, 5);
});

test('a Note offers the text look rows and its line, background and border styles', () => {
  expect(inputIdsOf(notePlugin)).toEqual(NOTE_INPUT_IDS);
  expect((notePlugin.styles ?? []).map((style) => style.id)).toEqual(NOTE_STYLE_IDS);
});

test('a Note starts in palette text at 14 px, its line in that colour over a raised, bordered label', () => {
  const settings = resolveSettingValues(notePlugin, {});
  expect(settings[TEXT_COLOR_INPUT_ID]).toBe(palette.text);
  expect(settings[TEXT_FONT_SIZE_INPUT_ID]).toBe(NOTE_FONT_SIZE_PX);
  expect(settings[TEXT_BOLD_INPUT_ID]).toBe(false);
  expect(settings[TEXT_ITALIC_INPUT_ID]).toBe(false);
  expect(readLineStyle(settings, NOTE_LINE_STYLE_ID)).toEqual({
    visible: true,
    color: palette.text,
    width: NOTE_LINE_WIDTH_PX,
    style: 'solid',
  });
  expect(readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID)).toEqual({ visible: true, color: palette.raised });
  expect(readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID)).toEqual({ visible: true, color: palette.borderStrong });
});

test('a drag that starts on a note label moves the label alone, however far it travels', () => {
  withMeasuringDocument(() => {
    for (const travel of [DRAG_TRAVEL, LABEL_OVERSHOOT_TRAVEL]) {
      const tool = noteToolOn(notePlugin, createPreviewToolHost());
      placeSelectedNote(tool, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
      dragNote(tool, LABEL_INSIDE_SPOT, addSpots(LABEL_INSIDE_SPOT, travel));
      expectNotePointsAt(tool, [NOTE_POINT_SPOT, addSpots(NOTE_LABEL_SPOT, travel)]);
    }
  });
});

test('a drag that starts on the middle of a note line moves both points by the same travel', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(notePlugin, createPreviewToolHost());
    placeSelectedNote(tool, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    dragNote(tool, LINE_MIDDLE_SPOT, addSpots(LINE_MIDDLE_SPOT, DRAG_TRAVEL));
    expectNotePointsAt(tool, [addSpots(NOTE_POINT_SPOT, DRAG_TRAVEL), addSpots(NOTE_LABEL_SPOT, DRAG_TRAVEL)]);
  });
});

test('an empty note is hit across the placeholder its label shows and missed just past it', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(notePlugin, createPreviewToolHost());
    const id = placeSelectedNote(tool, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    const [labelX, labelY] = NOTE_LABEL_SPOT;
    const edgeX = labelX + PLACEHOLDER_LABEL_WIDTH_PX;
    const drawings = drawingsOf(tool);
    expect(drawings.hits(id, edgeX - HIT_PROBE_INSET_PX, labelY)).toBe(true);
    expect(drawings.hits(id, edgeX + HIT_PROBE_INSET_PX, labelY)).toBe(false);
  });
});

test('a still press on a label asks for its editor at the label point, its origin at the box left edge', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = recordingNoteOn(notePlugin, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    stillPressNote(tool, LABEL_INSIDE_SPOT);
    expect(requests).toMatchObject([{ x: NOTE_LABEL_SPOT[0], y: NOTE_LABEL_SPOT[1], origin: LABEL_ORIGIN }]);
  });
});

test('a still press on a label above its point asks for its editor, its origin at the box bottom', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = recordingNoteOn(notePlugin, NOTE_POINT_SPOT, NOTE_LABEL_ABOVE_SPOT);
    stillPressNote(tool, ABOVE_LABEL_INSIDE_SPOT);
    expect(requests).toMatchObject([
      { x: NOTE_LABEL_ABOVE_SPOT[0], y: NOTE_LABEL_ABOVE_SPOT[1], origin: ABOVE_LABEL_ORIGIN },
    ]);
  });
});

test('Shift holds a label placed nearly level with its point level with it', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(notePlugin, { ...createPreviewToolHost(), isShiftHeld: () => true });
    placeNote(tool, NOTE_POINT_SPOT, NEARLY_LEVEL_LABEL_SPOT);
    const pointPrice = priceAtY(NOTE_POINT_SPOT[1]);
    const prices = exportedRecordOf(tool).points.map((point) => Number(point.price));
    expect(prices).toEqual([pointPrice, pointPrice]);
  });
});

test('the Note icon paints its dot at the lower left and the line running up to its label box', () => {
  const dot = iconShapeOf(notePlugin.icon, 'circle');
  expect(iconNumberAt(dot, 'cx')).toBe(ICON_DOT_X);
  expect(iconNumberAt(dot, 'cy')).toBe(ICON_DOT_Y);
  expect(iconNumberAt(dot, 'r')).toBe(ICON_DOT_RADIUS);
  expect(iconShapeOf(notePlugin.icon, 'path').attributes.d).toBe(ICON_LINE_PATH);
});

test('the Note icon paints its label box across the rest of its frame', () => {
  const box = iconShapeOf(notePlugin.icon, 'rect');
  expect(iconNumberAt(box, 'x')).toBe(ICON_BOX_X);
  expect(iconNumberAt(box, 'y')).toBe(ICON_BOX_Y);
  expect(iconNumberAt(box, 'width')).toBe(ICON_BOX_WIDTH);
  expect(iconNumberAt(box, 'height')).toBe(ICON_BOX_HEIGHT);
  expect(iconNumberAt(box, 'rx')).toBe(ICON_BOX_RADIUS);
});

test('a Price note offers the shared text rows, its label rows and the Note styles', () => {
  const ids = inputIdsOf(priceNotePlugin);
  expect(ids.slice(0, NOTE_INPUT_IDS.length)).toEqual(NOTE_INPUT_IDS);
  expect(ids.slice(-PRICE_NOTE_LABEL_INPUT_IDS.length)).toEqual(PRICE_NOTE_LABEL_INPUT_IDS);
  expect((priceNotePlugin.styles ?? []).map((style) => style.id)).toEqual(NOTE_STYLE_IDS);
});

test('a Price note starts its own text in the selection colour at 14 px and its label bright at 12 px', () => {
  const settings = resolveSettingValues(priceNotePlugin, {});
  expect({
    color: settings[TEXT_COLOR_INPUT_ID],
    size: settings[TEXT_FONT_SIZE_INPUT_ID],
    bold: settings[TEXT_BOLD_INPUT_ID],
    italic: settings[TEXT_ITALIC_INPUT_ID],
  }).toEqual({
    color: PRICE_NOTE_START_COLOR,
    size: PRICE_NOTE_OWN_TEXT_SIZE_PX,
    bold: false,
    italic: false,
  });
  expect(settings[PRICE_NOTE_LABEL_TEXT_COLOR_INPUT_ID]).toBe(PRICE_NOTE_LABEL_TEXT_COLOR);
  expect(settings[PRICE_NOTE_LABEL_SIZE_INPUT_ID]).toBe(PRICE_NOTE_LABEL_SIZE_PX);
  expect(readLineStyle(settings, NOTE_LINE_STYLE_ID)).toEqual({
    visible: true,
    color: PRICE_NOTE_START_COLOR,
    width: PRICE_NOTE_LINE_WIDTH_PX,
    style: 'solid',
  });
  for (const styleId of [TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID]) {
    expect(readFillStyle(settings, styleId)).toEqual({ visible: true, color: PRICE_NOTE_START_COLOR });
  }
});

test('a price note label writes the price of the first point in the digits the pane shows', () => {
  withMeasuringDocument(() => {
    const tool = pricedNoteOn(NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    expectLabelWritesPriceOf(tool, NOTE_POINT_SPOT);
  });
});

test('dragging the handle of the first point rewrites the price the label writes', () => {
  withMeasuringDocument(() => {
    const tool = pricedNoteOn(NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    dragNote(tool, NOTE_POINT_SPOT, RAISED_POINT_SPOT);
    expectNotePointsAt(tool, [RAISED_POINT_SPOT, NOTE_LABEL_SPOT]);
    const texts = writtenTextsOf(tool);
    expect(texts).toContain(writtenPriceOf(RAISED_POINT_SPOT));
    expect(texts).not.toContain(writtenPriceOf(NOTE_POINT_SPOT));
  });
});

test('dragging a price note label leaves the price it writes as it was', () => {
  withMeasuringDocument(() => {
    const tool = pricedNoteOn(NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    dragNote(tool, LABEL_INSIDE_SPOT, addSpots(LABEL_INSIDE_SPOT, DRAG_TRAVEL));
    expectNotePointsAt(tool, [NOTE_POINT_SPOT, addSpots(NOTE_LABEL_SPOT, DRAG_TRAVEL)]);
    expectLabelWritesPriceOf(tool, NOTE_POINT_SPOT);
  });
});

test('a price note paints its own text along the line joining its point to its label', () => {
  withMeasuringDocument(() => {
    const tool = pricedNoteOn(NOTE_POINT_SPOT, DIAGONAL_LABEL_SPOT);
    const ownTurns = paintedTextsOf(tool)
      .filter((painted) => painted.text === PRICE_NOTE_OWN_TEXT)
      .map((painted) => degreesOffLevel(painted.angle));
    expect(ownTurns).toHaveLength(1);
    for (const turn of ownTurns) {
      expect(turn).toBeCloseTo(DIAGONAL_LINE_DEGREES, 3);
    }
  });
});

test('a still press on a price note label asks for no text editor', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = recordingNoteOn(priceNotePlugin, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    stillPressNote(tool, LABEL_INSIDE_SPOT);
    expect(requests).toEqual([]);
  });
});

test('a price note label writes its price while the editor holds its own text, which stays unpainted', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(priceNotePlugin, { ...pricedHost(), isEditingText: () => true });
    placeSelectedNote(tool, NOTE_POINT_SPOT, NOTE_LABEL_SPOT);
    const texts = writtenTextsOf(tool);
    expect(texts).toContain(writtenPriceOf(NOTE_POINT_SPOT));
    expect(texts).not.toContain(PRICE_NOTE_OWN_TEXT);
  });
});

test('a selected price note tags the price of its first point on the price axis and no other price', () => {
  withMeasuringDocument(() => {
    const tool = pricedNoteOn(NOTE_POINT_SPOT, DIAGONAL_LABEL_SPOT);
    expect(priceAxisTextsOf(tool)).toEqual(['200']);
  });
});

test('a price note that is not selected tags no price on the price axis', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(priceNotePlugin, pricedHost());
    placeNote(tool, NOTE_POINT_SPOT, DIAGONAL_LABEL_SPOT);
    expect(priceAxisTextsOf(tool)).toEqual([]);
  });
});
