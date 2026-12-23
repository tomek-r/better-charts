import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { readFillStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import {
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../src/features/tools/lines/lineSettings';
import { calloutPlugin } from '../src/features/tools/notes/calloutPlugin';
import {
  MIN_TEXT_NOTE_WRAP_WIDTH,
  TEXT_NOTE_BACKGROUND_STYLE_ID,
  TEXT_NOTE_BORDER_STYLE_ID,
  TEXT_NOTE_WRAP_INPUTS,
  TEXT_NOTE_WRAP_WIDTH_INPUT_ID,
} from '../src/features/tools/notes/textNoteSettings';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { palette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { withMeasuringDocument } from './helpers/measuringDocument';
import {
  addSpots,
  DRAG_TRAVEL,
  dragNote,
  expectNotePointsAt,
  expectNoteTextLook,
  noteToolOn,
  placeSelectedNote,
  recordingNoteOn,
  stillPressNote,
  type NoteTool,
} from './helpers/noteDesk';
import { drawingsOf, exportedRecordOf, inputIdsOf, type PaneSpot } from './helpers/onePointTool';

/**
 * The Callout tool: the Inputs and Style rows it declares with the values it starts in, the drags its box
 * and wedge answer, the wrap grip it shows while its text wraps and the editor a still click asks for at
 * the centre of its box. Pure Node, no browser: every case reads the plugin's rows or drives a callout on
 * a preview host.
 */

/** The rows of the Callout tool's Inputs tab that hold its text look, before its wrap rows. */
const CALLOUT_TEXT_INPUT_IDS: readonly string[] = [
  TEXT_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_BOLD_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
];

/** The Style tab rows a Callout declares, in the order its dialog lists them. */
const CALLOUT_STYLE_IDS: readonly string[] = [TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID];

/** The size a Callout starts its text at, in pane CSS px, and the opacity it starts its background at. */
const CALLOUT_FONT_SIZE_PX = 14;
const CALLOUT_BACKGROUND_OPACITY_PERCENT = 70;

/** How far a Callout's box pads its text on every side, in pane CSS px. */
const CALLOUT_PADDING_PX = 10;

/** The pane spots a Callout's first and second presses land on, in pane CSS px. */
const CALLOUT_POINT_SPOT: PaneSpot = [100, 200];
const CALLOUT_CENTRE_SPOT: PaneSpot = [260, 200];

/** The pane spot on the wedge between the Callout's point and its box, clear of both. */
const CALLOUT_WEDGE_SPOT: PaneSpot = [130, 200];

/** The fraction of its box the editor origin holds for a Callout: its centre. */
const CALLOUT_EDITOR_ORIGIN = { x: 0.5, y: 0.5 };

/** The wrap width a wrapped Callout starts with, and how far right of its centre a case drags the grip. */
const CALLOUT_WRAP_START_WIDTH_PX = 120;
const WRAP_HANDLE_REACH_PX = 200;

/** The setting values that turn a note's wrap on at `wrapWidth`, in pane CSS px. */
function wrapValues(wrapWidth: number): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  for (const input of TEXT_NOTE_WRAP_INPUTS) {
    values[input.id] = input.id === TEXT_NOTE_WRAP_WIDTH_INPUT_ID ? wrapWidth : true;
  }
  return values;
}

/** A Callout placed and selected with its wrap on, so its wrap grip shows, ready for a grip drag. */
function wrappedCalloutTool(): NoteTool {
  const tool = noteToolOn(calloutPlugin, createPreviewToolHost());
  const drawingId = placeSelectedNote(tool, CALLOUT_POINT_SPOT, CALLOUT_CENTRE_SPOT);
  const settings = resolveSettingValues(calloutPlugin, wrapValues(CALLOUT_WRAP_START_WIDTH_PX));
  drawingsOf(tool).setSettings(drawingId, settings);
  return tool;
}

/** The middle of a wrapped Callout box's right edge, where its wrap grip stands, in pane CSS px. */
function wrapHandleSpot(): PaneSpot {
  return [CALLOUT_CENTRE_SPOT[0] + CALLOUT_WRAP_START_WIDTH_PX / 2 + CALLOUT_PADDING_PX, CALLOUT_CENTRE_SPOT[1]];
}

/** The wrap width a placed Callout holds in its settings, in pane CSS px. */
function wrapWidthOf(tool: NoteTool): unknown {
  const record = exportedRecordOf(tool) as unknown as {
    readonly settings: Readonly<Record<string, unknown>>;
  };
  return record.settings[TEXT_NOTE_WRAP_WIDTH_INPUT_ID];
}

test('a Callout offers the shared text rows, the wrap rows and its background and border styles', () => {
  const ids = inputIdsOf(calloutPlugin);
  expect(ids.slice(0, CALLOUT_TEXT_INPUT_IDS.length)).toEqual(CALLOUT_TEXT_INPUT_IDS);
  expect(ids.slice(CALLOUT_TEXT_INPUT_IDS.length)).toEqual(TEXT_NOTE_WRAP_INPUTS.map((input) => input.id));
  expect((calloutPlugin.styles ?? []).map((style) => style.id)).toEqual(CALLOUT_STYLE_IDS);
});

test('a Callout starts its text bright at 14 px over a selection-blue background and border', () => {
  const settings = resolveSettingValues(calloutPlugin, {});
  expectNoteTextLook(settings, palette.textBright, CALLOUT_FONT_SIZE_PX);
  expect(readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID)).toEqual({
    visible: true,
    color: withOpacityPercent(palette.selection, CALLOUT_BACKGROUND_OPACITY_PERCENT),
  });
  expect(readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID)).toEqual({
    visible: true,
    color: palette.selection,
  });
});

test('a drag on a Callout box moves the centre of its box alone', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(calloutPlugin, createPreviewToolHost());
    placeSelectedNote(tool, CALLOUT_POINT_SPOT, CALLOUT_CENTRE_SPOT);
    dragNote(tool, CALLOUT_CENTRE_SPOT, addSpots(CALLOUT_CENTRE_SPOT, DRAG_TRAVEL));
    expectNotePointsAt(tool, [CALLOUT_POINT_SPOT, addSpots(CALLOUT_CENTRE_SPOT, DRAG_TRAVEL)]);
  });
});

test('a drag on a Callout point handle moves its point alone', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(calloutPlugin, createPreviewToolHost());
    placeSelectedNote(tool, CALLOUT_POINT_SPOT, CALLOUT_CENTRE_SPOT);
    dragNote(tool, CALLOUT_POINT_SPOT, addSpots(CALLOUT_POINT_SPOT, DRAG_TRAVEL));
    expectNotePointsAt(tool, [addSpots(CALLOUT_POINT_SPOT, DRAG_TRAVEL), CALLOUT_CENTRE_SPOT]);
  });
});

test('a drag on a Callout wedge moves its point and its box together', () => {
  withMeasuringDocument(() => {
    const tool = noteToolOn(calloutPlugin, createPreviewToolHost());
    placeSelectedNote(tool, CALLOUT_POINT_SPOT, CALLOUT_CENTRE_SPOT);
    dragNote(tool, CALLOUT_WEDGE_SPOT, addSpots(CALLOUT_WEDGE_SPOT, DRAG_TRAVEL));
    expectNotePointsAt(tool, [addSpots(CALLOUT_POINT_SPOT, DRAG_TRAVEL), addSpots(CALLOUT_CENTRE_SPOT, DRAG_TRAVEL)]);
  });
});

test('the wrap grip sets the wrap width to twice its distance from the centre less the paddings', () => {
  withMeasuringDocument(() => {
    const tool = wrappedCalloutTool();
    const pointerX = CALLOUT_CENTRE_SPOT[0] + WRAP_HANDLE_REACH_PX;
    dragNote(tool, wrapHandleSpot(), [pointerX, CALLOUT_CENTRE_SPOT[1]]);
    expect(wrapWidthOf(tool)).toBe(2 * (WRAP_HANDLE_REACH_PX - CALLOUT_PADDING_PX));
  });
});

test('the wrap grip stops at the narrowest width a note wraps at', () => {
  withMeasuringDocument(() => {
    const tool = wrappedCalloutTool();
    dragNote(tool, wrapHandleSpot(), CALLOUT_CENTRE_SPOT);
    expect(wrapWidthOf(tool)).toBe(MIN_TEXT_NOTE_WRAP_WIDTH);
  });
});

test('a still click on a Callout asks for its editor at the centre of its box', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = recordingNoteOn(calloutPlugin, CALLOUT_POINT_SPOT, CALLOUT_CENTRE_SPOT);
    stillPressNote(tool, CALLOUT_CENTRE_SPOT);
    expect(requests).toMatchObject([
      { x: CALLOUT_CENTRE_SPOT[0], y: CALLOUT_CENTRE_SPOT[1], origin: CALLOUT_EDITOR_ORIGIN },
    ]);
  });
});
