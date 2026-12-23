import { expect } from '@playwright/test';
import type { ChartDrawingTextEditRequest } from '../../src/features/chart/engine/tools/toolContract';
import {
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../../src/features/tools/lines/lineSettings';
import { createPreviewToolHost } from './fakeToolHost';
import { clickPane, drawingsOf, exportedRecordOf, soleDrawingId, type PaneSpot } from './onePointTool';

/**
 * The preview pane layout, placement, drag and editor helpers the Note and Callout cases share: the pane
 * size and slot spacing that turn a pane spot into the time and price a saved point reads, placing a note
 * that takes a point and then its placement, dragging one, asking it for its editor and checking the points
 * it exports.
 */

/** The press phase a press on a drawing already made edits it in, and the phase that ends a press. */
const EDIT_EXISTING_PHASE = 'editExistingDrawing';
const RELEASED_PHASE = 'released';

/** How the preview host lays its pane out: its height, the pane px a bar slot spans and the time it holds. */
export const PANE_HEIGHT_PX = 400;
export const BAR_SPACING_PX = 20;
const SECONDS_PER_BAR = 60;
const FIRST_BAR_SECONDS = 1020;
const MS_PER_SECOND = 1000;

/** The travel a case drags a selected note by, on whole bar slots, in pane CSS px. */
export const DRAG_TRAVEL: PaneSpot = [40, 60];

/** The preview host a case drives a note on. */
export type PreviewHost = ReturnType<typeof createPreviewToolHost>;

/** The tool a case presses, in the shape the one-point helpers read it. */
export type NoteTool = Parameters<typeof clickPane>[0];

/** The plugin a case builds its tool from: any note tool whose class takes the preview host. */
export type NotePlugin = { readonly toolClass: new (host: PreviewHost) => NoteTool };

/** The tool a note plugin builds on a preview host, which every case presses and reads. */
export function noteToolOn(plugin: NotePlugin, host: PreviewHost): NoteTool {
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

/** Places a note with its first point at `point` and its placement at `second`, and returns its drawing. */
export function placeNote(tool: NoteTool, point: PaneSpot, second: PaneSpot): string {
  clickPane(tool, point);
  clickPane(tool, second);
  return soleDrawingId(tool);
}

/** Places a note and selects it, so a press on it edits it rather than placing another point. */
export function placeSelectedNote(tool: NoteTool, point: PaneSpot, second: PaneSpot): string {
  const id = placeNote(tool, point, second);
  drawingsOf(tool).select(id);
  return id;
}

/**
 * A note placed and selected on a host that records the editor requests made of it. Placing a note may ask
 * for the editor itself, so the requests a case reads start empty.
 */
export function recordingNoteOn(
  plugin: NotePlugin,
  point: PaneSpot,
  second: PaneSpot,
): { tool: NoteTool; requests: ChartDrawingTextEditRequest[] } {
  const requests: ChartDrawingTextEditRequest[] = [];
  const tool = noteToolOn(plugin, recordingHost(requests));
  placeSelectedNote(tool, point, second);
  requests.length = 0;
  return { tool, requests };
}

/** Presses a selected note at `from`, drags the pointer to `to` and releases it there. */
export function dragNote(tool: NoteTool, from: PaneSpot, to: PaneSpot): void {
  tool.pointerDown?.(...from, EDIT_EXISTING_PHASE);
  tool.pointerMove?.(...to);
  tool.pointerUp?.(RELEASED_PHASE);
}

/** Presses a selected note at `spot` and releases it there without moving, which asks for its editor. */
export function stillPressNote(tool: NoteTool, spot: PaneSpot): void {
  dragNote(tool, spot, spot);
}

/** The spot a travel of `travel` reaches from `spot`, in pane CSS px. */
export function addSpots(spot: PaneSpot, travel: PaneSpot): PaneSpot {
  return [spot[0] + travel[0], spot[1] + travel[1]];
}

/** The time a pane x stands for on the preview host. */
function timeMsAtX(x: number): number {
  return (FIRST_BAR_SECONDS + (x / BAR_SPACING_PX) * SECONDS_PER_BAR) * MS_PER_SECOND;
}

/** The price a pane y stands for on the preview host. */
export function priceAtY(y: number): number {
  return PANE_HEIGHT_PX - y;
}

/** Checks the note a tool exports holds a point on each of `spots`, in the order it holds them. */
export function expectNotePointsAt(tool: NoteTool, spots: readonly PaneSpot[]): void {
  const { points } = exportedRecordOf(tool);
  expect(points).toHaveLength(spots.length);
  expect(points.map((point) => point.timeMs)).toEqual(spots.map(([x]) => timeMsAtX(x)));
  expect(points.map((point) => Number(point.price))).toEqual(spots.map(([, y]) => priceAtY(y)));
}

/** Checks a note's text settings hold `color` at `sizePx`, in pane CSS px, with neither bold nor italic. */
export function expectNoteTextLook(settings: Readonly<Record<string, unknown>>, color: string, sizePx: number): void {
  expect({
    color: settings[TEXT_COLOR_INPUT_ID],
    size: settings[TEXT_FONT_SIZE_INPUT_ID],
    bold: settings[TEXT_BOLD_INPUT_ID],
    italic: settings[TEXT_ITALIC_INPUT_ID],
  }).toEqual({
    color,
    size: sizePx,
    bold: false,
    italic: false,
  });
}
