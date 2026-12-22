import { expect, test } from '@playwright/test';
import type { SettingInputDefinition } from '../src/features/chart/engine/settings/settingInputs';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { arrowLinePlugin } from '../src/features/tools/arrows/arrowLinePlugin';
import { ARROW_COLOR_STYLE_ID, arrowMarkerPlugin } from '../src/features/tools/arrows/arrowMarkerPlugin';
import { arrowMarkDownPlugin, arrowMarkUpPlugin } from '../src/features/tools/arrows/arrowMarkPlugin';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { readFillStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import {
  LEFT_END_INPUT_ID,
  RIGHT_END_INPUT_ID,
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../src/features/tools/lines/lineSettings';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The arrow tools: the presses that place one drawing of each, the presses that select them, the drags that
 * move them, the defaults each drawing starts with as its record exports them, and the arrowhead the arrow
 * line's right end starts with. Pure Node, no browser: every press and drag goes straight to the tool class on
 * the host that maps a pointer to a time and a price.
 */

/** A pane point in CSS px on the preview host. */
type PaneSpot = readonly [number, number];

/** The drawings surface a tool holds the drawings it placed on. */
type DrawingsSurface = NonNullable<ChartTool['drawings']>;

/** One drawing as the drawings surface exports it. */
type ExportedRecord = ReturnType<DrawingsSurface['exportRecords']>[number];

/** One exported anchor with the time and the price the host resolved, so a test reads both as plain values. */
type KnownAnchor = ExportedRecord['points'][number] & { readonly timeMs: number; readonly price: string };

/** One arrow drawing placed on the preview host: the tool that holds it and the record it exports now. */
interface PlacedArrow {
  readonly tool: ChartTool;
  readonly drawingId: string;
  readonly record: ExportedRecord;
}

/** A placed drawing dragged by its body, with the anchors it exported before the drag and after it. */
interface BodyDrag {
  readonly before: readonly KnownAnchor[];
  readonly after: readonly KnownAnchor[];
}

/** The four arrow tools, in the order the arrow section of the rail lists them. */
const ARROW_PLUGINS: readonly ChartToolPlugin[] = [
  arrowMarkerPlugin,
  arrowLinePlugin,
  arrowMarkUpPlugin,
  arrowMarkDownPlugin,
];

/** The arrow drawings whose own geometry places their text, so they offer no alignment row to set. */
const ARROW_TEXT_PLACED_PLUGINS: readonly ChartToolPlugin[] = [
  arrowMarkerPlugin,
  arrowMarkUpPlugin,
  arrowMarkDownPlugin,
];

/** The five text rows such a drawing offers: what its text says and how it looks, and nothing else. */
const ARROW_TEXT_ROW_IDS: readonly string[] = [
  TEXT_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_BOLD_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
];

/** The section of the shapes rail group the arrow tools sit in, before the shapes themselves. */
const ARROW_SECTION = { id: 'shapes', label: 'Brushes, arrows and shapes', section: 'Arrows' };

/** How many CSS px the preview host maps to one minute bar. */
const PX_PER_BAR = 20;

/** How long one minute bar lasts, in the milliseconds the drawings export their times in. */
const BAR_MS = 60_000;

/** How many bars every drag below travels, on the price the press found the drawing at. */
const DRAG_BARS = 2;

/** The time travel a drag of two bars makes, as the export writes it. */
const DRAG_TRAVEL_MS = DRAG_BARS * BAR_MS;

/** The time travel each anchor of a two-anchor drawing makes: the marker's tail and tip, the arrow line's pair. */
const TWO_ANCHOR_TRAVELS: readonly number[] = [DRAG_TRAVEL_MS, DRAG_TRAVEL_MS];

/** The time travel the one anchor of a mark makes under the same drag. */
const SINGLE_ANCHOR_TRAVELS: readonly number[] = [DRAG_TRAVEL_MS];

/** The arrow marker's two presses: its tail, then its tip a hundred pixels below it. */
const MARKER_PRESSES: readonly PaneSpot[] = [
  [100, 100],
  [100, 200],
];

/** A pane point inside the marker's body, on its axis sixty pixels below the tail. */
const INSIDE_MARKER: PaneSpot = [100, 160];

/** A pane point beside the marker's body, further off its axis than its head reaches there. */
const BESIDE_MARKER: PaneSpot = [115, 160];

/** The up mark's one press, a point inside the box it is selected by, and one past its stem. */
const MARK_UP_TIP: PaneSpot = [100, 100];
const INSIDE_UP_MARK: PaneSpot = [100, 110];
const PAST_UP_MARK: PaneSpot = [100, 130];

/** The down mark's one press, a point inside the box above it, and one below its tip. */
const MARK_DOWN_TIP: PaneSpot = [100, 300];
const INSIDE_DOWN_MARK: PaneSpot = [100, 290];
const BELOW_DOWN_MARK: PaneSpot = [100, 310];

/** The arrow line's two presses: a flat segment a hundred pixels long, and a point on it. */
const ARROW_LINE_PRESSES: readonly PaneSpot[] = [
  [100, 100],
  [200, 100],
];

/** A pane point on the arrow line's segment, and one well below it. */
const ON_ARROW_LINE: PaneSpot = [150, 100];
const BESIDE_ARROW_LINE: PaneSpot = [150, 130];

/** One click on the pane: the pointer down and back up on the same spot. */
function clickPane(tool: ChartTool, spot: PaneSpot): void {
  const [x, y] = spot;
  tool.pointerDown?.(x, y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The drawings a tool holds what it placed on. */
function drawingsOf(tool: ChartTool): DrawingsSurface {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('the arrow tool holds no drawings');
  }
  return drawings;
}

/** The id the one drawing a tool holds is kept under. */
function soleDrawingId(tool: ChartTool): string {
  const drawingIds = drawingsOf(tool).drawingIds();
  expect(drawingIds).toHaveLength(1);
  return drawingIds[0];
}

/** The one drawing a tool holds, as the collection exports it now. */
function exportedRecordOf(tool: ChartTool): ExportedRecord {
  const records = drawingsOf(tool).exportRecords();
  expect(records).toHaveLength(1);
  return records[0];
}

/** One arrow drawing placed with its own presses, its record already exported for the test to read. */
function placeArrow(plugin: ChartToolPlugin, presses: readonly PaneSpot[]): PlacedArrow {
  const tool = new plugin.toolClass(createPreviewToolHost());
  for (const spot of presses) {
    clickPane(tool, spot);
  }
  return { tool, drawingId: soleDrawingId(tool), record: exportedRecordOf(tool) };
}

/** Whether a press at a pane point lands on the placed drawing. */
function selects(placed: PlacedArrow, spot: PaneSpot): boolean {
  return drawingsOf(placed.tool).hits(placed.drawingId, ...spot);
}

/** The ids a plugin's Inputs declare, in the order its dialog lists them. */
function inputIdsOf(plugin: ChartToolPlugin): readonly string[] {
  return (plugin.inputs ?? []).map((input) => input.id);
}

/** The row a plugin's Inputs declare under one id, or undefined while it declares none. */
function inputRowOf(plugin: ChartToolPlugin, inputId: string): SettingInputDefinition | undefined {
  return (plugin.inputs ?? []).find((input) => input.id === inputId);
}

/** The anchors a record exports, with the time and the price the host resolved for each. */
function knownAnchorsOf(record: ExportedRecord): readonly KnownAnchor[] {
  return record.points.map((point) => {
    const { timeMs, price } = point;
    if (timeMs === null || price === null) {
      throw new Error('the arrow drawing exports an anchor the host could not place');
    }
    return { ...point, timeMs, price };
  });
}

/** How far each anchor moved in time, in the milliseconds the export writes its times in. */
function timeTravels(before: readonly KnownAnchor[], after: readonly KnownAnchor[]): readonly number[] {
  return after.map((anchor, index) => anchor.timeMs - before[index].timeMs);
}

/** The prices a drawing's anchors are exported with, which a drag along one price leaves alone. */
function pricesOf(anchors: readonly KnownAnchor[]): readonly string[] {
  return anchors.map((anchor) => anchor.price);
}

/** Drags the placed drawing by its body: selects it, presses a point on it and moves two bars right. */
function dragBody(placed: PlacedArrow, from: PaneSpot): void {
  drawingsOf(placed.tool).select(placed.drawingId);
  const grabbed = placed.tool.pointerDown?.(from[0], from[1], 'editExistingDrawing');
  expect(grabbed).toBe(true);
  placed.tool.pointerMove?.(from[0] + DRAG_BARS * PX_PER_BAR, from[1]);
  placed.tool.pointerUp?.('released');
}

/** Drags the placed drawing by a point on its body and keeps its anchors from before and after the drag. */
function bodyDrag(placed: PlacedArrow, from: PaneSpot): BodyDrag {
  const before = knownAnchorsOf(placed.record);
  dragBody(placed, from);
  return { before, after: knownAnchorsOf(exportedRecordOf(placed.tool)) };
}

/** Expects a body drag to carry every anchor by the given travels in time, leaving every price where it was. */
function expectBodyDragTravel(drag: BodyDrag, travels: readonly number[]): void {
  expect(timeTravels(drag.before, drag.after)).toEqual(travels);
  expect(pricesOf(drag.after)).toEqual(pricesOf(drag.before));
}

test('the four arrow tools sit in the arrows section of the shapes rail group, in rail order', () => {
  expect(ARROW_PLUGINS.map((plugin) => plugin.id)).toEqual([
    'arrowMarker',
    'arrowLine',
    'arrowMarkUp',
    'arrowMarkDown',
  ]);
  for (const plugin of ARROW_PLUGINS) {
    expect(plugin.railGroup).toEqual(ARROW_SECTION);
  }
});

test('each arrow tool places one drawing with its own number of presses', () => {
  const placements: readonly { readonly plugin: ChartToolPlugin; readonly presses: readonly PaneSpot[] }[] = [
    { plugin: arrowMarkerPlugin, presses: MARKER_PRESSES },
    { plugin: arrowLinePlugin, presses: ARROW_LINE_PRESSES },
    { plugin: arrowMarkUpPlugin, presses: [MARK_UP_TIP] },
    { plugin: arrowMarkDownPlugin, presses: [MARK_DOWN_TIP] },
  ];
  for (const { plugin, presses } of placements) {
    const tool = new plugin.toolClass(createPreviewToolHost());
    for (const [index, spot] of presses.entries()) {
      clickPane(tool, spot);
      const committed = index === presses.length - 1;
      expect(drawingsOf(tool).drawingIds()).toHaveLength(committed ? 1 : 0);
    }
  }
});

test('the arrow marker starts blue with a bold 16 px label of the same colour and none of its own', () => {
  const marker = placeArrow(arrowMarkerPlugin, MARKER_PRESSES);
  const settings = marker.record.settings;
  expect(readFillStyle(settings, ARROW_COLOR_STYLE_ID).color).toBe('#2962ff');
  expect(settings[TEXT_COLOR_INPUT_ID]).toBe('#2962ff');
  expect(settings[TEXT_FONT_SIZE_INPUT_ID]).toBe(16);
  expect(settings[TEXT_BOLD_INPUT_ID]).toBe(true);
  expect(settings[TEXT_INPUT_ID]).toBe('');
});

test('the arrow marks start in green and red with a plain 14 px label of the same colour', () => {
  const up = placeArrow(arrowMarkUpPlugin, [MARK_UP_TIP]);
  const down = placeArrow(arrowMarkDownPlugin, [MARK_DOWN_TIP]);
  expect(readFillStyle(up.record.settings, ARROW_COLOR_STYLE_ID).color).toBe('#4caf50');
  expect(readFillStyle(down.record.settings, ARROW_COLOR_STYLE_ID).color).toBe('#f23645');
  expect(up.record.settings[TEXT_COLOR_INPUT_ID]).toBe('#4caf50');
  expect(down.record.settings[TEXT_COLOR_INPUT_ID]).toBe('#f23645');
  for (const mark of [up, down]) {
    expect(mark.record.settings[TEXT_FONT_SIZE_INPUT_ID]).toBe(14);
    expect(mark.record.settings[TEXT_BOLD_INPUT_ID]).toBe(false);
    expect(mark.record.settings[TEXT_INPUT_ID]).toBe('');
  }
});

test('the marker and the marks declare the five text rows and no alignment row their geometry decides', () => {
  for (const plugin of ARROW_TEXT_PLACED_PLUGINS) {
    expect(inputIdsOf(plugin)).toEqual(ARROW_TEXT_ROW_IDS);
  }
});

test('the marker declares its Bold row on by default and the marks declare theirs off', () => {
  expect(inputRowOf(arrowMarkerPlugin, TEXT_BOLD_INPUT_ID)).toMatchObject({ defaultValue: true });
  expect(inputRowOf(arrowMarkUpPlugin, TEXT_BOLD_INPUT_ID)).toMatchObject({ defaultValue: false });
  expect(inputRowOf(arrowMarkDownPlugin, TEXT_BOLD_INPUT_ID)).toMatchObject({ defaultValue: false });
});

test('a press selects the arrow marker on its body and misses it beside it', () => {
  const marker = placeArrow(arrowMarkerPlugin, MARKER_PRESSES);
  expect(selects(marker, INSIDE_MARKER)).toBe(true);
  expect(selects(marker, BESIDE_MARKER)).toBe(false);
});

test('a press selects an arrow mark on its box and misses it past the stem', () => {
  const up = placeArrow(arrowMarkUpPlugin, [MARK_UP_TIP]);
  expect(selects(up, INSIDE_UP_MARK)).toBe(true);
  expect(selects(up, PAST_UP_MARK)).toBe(false);

  const down = placeArrow(arrowMarkDownPlugin, [MARK_DOWN_TIP]);
  expect(selects(down, INSIDE_DOWN_MARK)).toBe(true);
  expect(selects(down, BELOW_DOWN_MARK)).toBe(false);
});

test('a press selects the arrow line on its segment and misses it beside it', () => {
  const line = placeArrow(arrowLinePlugin, ARROW_LINE_PRESSES);
  expect(selects(line, ON_ARROW_LINE)).toBe(true);
  expect(selects(line, BESIDE_ARROW_LINE)).toBe(false);
});

test('dragging the marker body moves its tail and its tip by the same bars and the same price', () => {
  const marker = placeArrow(arrowMarkerPlugin, MARKER_PRESSES);
  expectBodyDragTravel(bodyDrag(marker, INSIDE_MARKER), TWO_ANCHOR_TRAVELS);
});

test('dragging an arrow mark by its body moves its tip', () => {
  const up = placeArrow(arrowMarkUpPlugin, [MARK_UP_TIP]);
  expectBodyDragTravel(bodyDrag(up, INSIDE_UP_MARK), SINGLE_ANCHOR_TRAVELS);

  const down = placeArrow(arrowMarkDownPlugin, [MARK_DOWN_TIP]);
  expectBodyDragTravel(bodyDrag(down, INSIDE_DOWN_MARK), SINGLE_ANCHOR_TRAVELS);
});

test('dragging the arrow line by its body moves both of its anchors', () => {
  const line = placeArrow(arrowLinePlugin, ARROW_LINE_PRESSES);
  expectBodyDragTravel(bodyDrag(line, ON_ARROW_LINE), TWO_ANCHOR_TRAVELS);
});

test('the arrow line starts with an arrowhead at its right end, and the trend line keeps plain ends', () => {
  const arrow = placeArrow(arrowLinePlugin, ARROW_LINE_PRESSES);
  expect(arrow.record.settings[RIGHT_END_INPUT_ID]).toBe('arrow');
  expect(arrow.record.settings[LEFT_END_INPUT_ID]).toBe('normal');

  const trend = placeArrow(trendlinePlugin, ARROW_LINE_PRESSES);
  expect(trend.record.settings[RIGHT_END_INPUT_ID]).toBe('normal');
  expect(trend.record.settings[LEFT_END_INPUT_ID]).toBe('normal');
});

test('the arrow line declares the same line style and anchors as the trend line', () => {
  expect(arrowLinePlugin.styles).toEqual(trendlinePlugin.styles);
  expect(arrowLinePlugin.points).toEqual(trendlinePlugin.points);
});
