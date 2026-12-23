import { expect, test } from '@playwright/test';
import { settingInput, type SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type {
  ChartDrawingTextEditRequest,
  ChartDrawingTextLook,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  pointDrawingToolOf,
  type GeometricHandle,
  type GeometricTextBlock,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../src/features/tools/geometry/pointDrawingTool';
import type { TextBlockBox } from '../src/features/tools/notes/textBlock';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/** The id the block test tool is registered under. */
const TOOL_ID = 'drawing-text-block-test';
/** The settings key the tool's own text input holds. */
const TEXT_KEY = 'text';
/** The settings key the settings handle writes. */
const SETTING_KEY = 'weight';
/** The tool's own text input, which every placement resolves. */
const TEXT_INPUT = settingInput('string', TEXT_KEY, 'Text', '');
/** The settings input the settings handle writes through. */
const SETTING_INPUT = settingInput('string', SETTING_KEY, 'Weight', '');
/** The anchors one test drawing holds, and the presses that place it. */
const ANCHOR_COUNT = 1;
/** The anchor kind every test drawing's anchor holds. */
const ANCHOR_KIND = 'timePrice' as const;
/** The pane point of the press that places a test drawing, clear of its block. */
const PLACEMENT_POINT: PanePoint = { x: 20, y: 200 };
/** The box of the text block every test drawing reports. */
const BLOCK_BOX: TextBlockBox = { x: 0, y: 60, width: 40, height: 24 };
/** The pivot the editor stands on, inside the block. */
const BLOCK_PIVOT: PanePoint = { x: 20, y: 72 };
/** The fraction of the editor's own width and height that stays on the pivot. */
const BLOCK_ORIGIN = { x: 0.25, y: 0.5 };
/** The look the test drawing paints its text block in. */
const BLOCK_LOOK: ChartDrawingTextLook = {
  fontSize: 14,
  bold: false,
  italic: false,
  color: '#ffffff',
  paddingX: 4,
  paddingY: 2,
  align: 'center',
  placeholder: 'Note',
};
/** The text the test drawing retrieves through its block. */
const BLOCK_TEXT = 'Note';
/** The text block every block test drawing reports. */
const TEXT_BLOCK: GeometricTextBlock = {
  box: BLOCK_BOX,
  pivot: BLOCK_PIVOT,
  origin: BLOCK_ORIGIN,
  look: BLOCK_LOOK,
  text: BLOCK_TEXT,
};
/** The pane point of the settings handle, inside the block so its grip wins over the block. */
const SETTINGS_HANDLE_POINT: PanePoint = { x: 10, y: 72 };
/** The setting a drag through the settings handle writes. */
const CHANGED_SETTINGS: SettingValues = { [SETTING_KEY]: 'bold' };
/** A handle that sets the test setting from the pointer instead of moving anchors. */
const SETTINGS_HANDLE: GeometricHandle = {
  id: 'settings',
  x: SETTINGS_HANDLE_POINT.x,
  y: SETTINGS_HANDLE_POINT.y,
  shape: 'square',
  onDrag: (startAnchors) => [...startAnchors],
  settingsDrag: () => CHANGED_SETTINGS,
};
/** The pane x up to which a hover-tracking test drawing answers the pointer. */
const HOVER_HIT_RIGHT_PX = 60;
/** A pane point on that drawing, and one clear of it. */
const HOVER_POINT: PanePoint = { x: 40, y: 200 };
const CLEAR_POINT: PanePoint = { x: 120, y: 200 };

/** One placed block tool and everything its host recorded. */
interface BlockToolRun {
  readonly tool: PointDrawingTool;
  readonly requests: readonly ChartDrawingTextEditRequest[];
  changeCount(): number;
  repaintCount(): number;
}

/** Builds a block tool on the preview host, selecting every drawing it places and recording edits and changes. */
function blockToolRun(spec: GeometricToolSpec): BlockToolRun {
  const requests: ChartDrawingTextEditRequest[] = [];
  let changes = 0;
  let repaints = 0;
  let tool: PointDrawingTool | null = null;
  const host: ChartToolHost = {
    ...createPreviewToolHost(),
    drawingPlaced: (drawingId) => {
      tool?.drawings.select(drawingId);
    },
    requestTextEdit: (request) => {
      requests.push(request);
    },
    drawingsChanged: () => {
      changes += 1;
    },
    requestRepaint: () => {
      repaints += 1;
    },
  };
  const Tool = pointDrawingToolOf(spec);
  const created = new Tool(host);
  tool = created;
  return { tool: created, requests, changeCount: () => changes, repaintCount: () => repaints };
}

/** The test spec: one anchor, both settings inputs and, when asked for, the block and the settings handle. */
function testSpec(textBlockOf?: GeometricToolSpec['textBlockOf'], handle?: GeometricHandle): GeometricToolSpec {
  return {
    toolId: TOOL_ID,
    pointCount: ANCHOR_COUNT,
    anchorKind: ANCHOR_KIND,
    rules: {
      inputs: [TEXT_INPUT, SETTING_INPUT],
      points: { min: ANCHOR_COUNT, max: ANCHOR_COUNT, anchor: ANCHOR_KIND },
    },
    paint: () => undefined,
    hitTest: () => true,
    ...(textBlockOf === undefined ? {} : { textBlockOf }),
    ...(handle === undefined ? {} : { handlesFor: () => [handle] }),
  };
}

/** The text block every block test drawing reports. */
function textBlockOf(): GeometricTextBlock {
  return TEXT_BLOCK;
}

/**
 * A spec whose hit test records the hovered flag it is told, and whose drawing answers the pointer up to
 * `HOVER_HIT_RIGHT_PX`.
 */
function hitRecordingSpec(told: Array<boolean | undefined>): GeometricToolSpec {
  return {
    ...testSpec(),
    hitTest: (x, _y, context) => {
      told.push(context.hovered);
      return x <= HOVER_HIT_RIGHT_PX;
    },
  };
}

/** That spec asking the tool to keep which of its drawings the pointer rests on. */
function hoverTrackingSpec(told: Array<boolean | undefined>): GeometricToolSpec {
  return { ...hitRecordingSpec(told), tracksHover: true };
}

/** Places one test drawing with a single press at the placement point. */
function placeDrawing(tool: PointDrawingTool): void {
  expect(tool.pointerDown(PLACEMENT_POINT.x, PLACEMENT_POINT.y, 'startNewDrawing')).toBe(true);
  tool.pointerUp('released');
}

/** Presses the point on the already selected drawing to edit it. */
function pressDrawing(tool: PointDrawingTool, point: PanePoint): void {
  expect(tool.pointerDown(point.x, point.y, 'editExistingDrawing')).toBe(true);
}

/** The value the test setting holds on the one drawing the tool placed. */
function settingOf(tool: PointDrawingTool): unknown {
  const [entry] = tool.drawings.entries();
  return entry.settings[SETTING_KEY];
}

test.describe('a drawing with a text block', () => {
  test('placement asks the editor once with the block origin, look, text and pivot', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeDrawing(run.tool);
    expect(run.requests).toHaveLength(1);
    const [request] = run.requests;
    expect(request.toolId).toBe(TOOL_ID);
    expect(request.origin).toEqual(BLOCK_ORIGIN);
    expect(request.look).toEqual(BLOCK_LOOK);
    expect(request.currentText).toBe(BLOCK_TEXT);
    expect(request.x).toBe(BLOCK_PIVOT.x);
    expect(request.y).toBe(BLOCK_PIVOT.y);
  });

  test('a still click inside the block asks the editor again', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeDrawing(run.tool);
    pressDrawing(run.tool, BLOCK_PIVOT);
    run.tool.pointerUp('released');
    expect(run.requests).toHaveLength(2);
    expect(run.requests[1]).toEqual(run.requests[0]);
  });

  test('a press that travels moves the drawing and asks nothing', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeDrawing(run.tool);
    const before = JSON.stringify(run.tool.drawings.exportRecords());
    pressDrawing(run.tool, BLOCK_PIVOT);
    expect(run.tool.pointerMove(BLOCK_PIVOT.x + 20, BLOCK_PIVOT.y)).toBe(true);
    run.tool.pointerUp('released');
    expect(JSON.stringify(run.tool.drawings.exportRecords())).not.toBe(before);
    expect(run.requests).toHaveLength(1);
    expect(run.changeCount()).toBe(1);
  });

  test('a tool without a block asks nothing on placement', () => {
    const run = blockToolRun(testSpec());
    placeDrawing(run.tool);
    expect(run.requests).toHaveLength(0);
  });

  test('a settings handle sets the setting and reports the change once', () => {
    const run = blockToolRun(testSpec(textBlockOf, SETTINGS_HANDLE));
    placeDrawing(run.tool);
    pressDrawing(run.tool, SETTINGS_HANDLE_POINT);
    expect(run.tool.pointerMove(SETTINGS_HANDLE_POINT.x, SETTINGS_HANDLE_POINT.y + 20)).toBe(true);
    expect(run.changeCount()).toBe(0);
    run.tool.pointerUp('released');
    expect(settingOf(run.tool)).toBe(CHANGED_SETTINGS[SETTING_KEY]);
    expect(run.changeCount()).toBe(1);
    expect(run.requests).toHaveLength(1);
  });

  test('a cancelled settings drag puts the starting setting back', () => {
    const run = blockToolRun(testSpec(textBlockOf, SETTINGS_HANDLE));
    placeDrawing(run.tool);
    const start = settingOf(run.tool);
    pressDrawing(run.tool, SETTINGS_HANDLE_POINT);
    expect(run.tool.pointerMove(SETTINGS_HANDLE_POINT.x, SETTINGS_HANDLE_POINT.y + 20)).toBe(true);
    expect(settingOf(run.tool)).toBe(CHANGED_SETTINGS[SETTING_KEY]);
    run.tool.pointerUp('cancelled');
    expect(settingOf(run.tool)).toBe(start);
    expect(run.changeCount()).toBe(0);
  });

  test('a locked drawing opens no editor on a click', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeDrawing(run.tool);
    const [drawingId] = run.tool.drawings.drawingIds();
    run.tool.drawings.setLocked(drawingId, true);
    expect(run.tool.pointerDown(BLOCK_PIVOT.x, BLOCK_PIVOT.y, 'editExistingDrawing')).toBe(false);
    run.tool.pointerUp('released');
    expect(run.requests).toHaveLength(1);
  });
});

test.describe('a drawing whose tool keeps which of its drawings the pointer rests on', () => {
  test('the pointer resting on a drawing is told to it as hovered, and off it once it leaves', () => {
    const told: Array<boolean | undefined> = [];
    const run = blockToolRun(hoverTrackingSpec(told));
    placeDrawing(run.tool);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(CLEAR_POINT.x, CLEAR_POINT.y);

    expect(told).toEqual([false, true, true]);
  });

  test('the tool repaints when the drawing the pointer rests on changes, and not while it stays', () => {
    const run = blockToolRun(hoverTrackingSpec([]));
    placeDrawing(run.tool);
    const repaints = run.repaintCount();

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    expect(run.repaintCount()).toBe(repaints + 1);
    run.tool.pointerMove(HOVER_POINT.x + 1, HOVER_POINT.y);
    expect(run.repaintCount()).toBe(repaints + 1);
    run.tool.pointerMove(CLEAR_POINT.x, CLEAR_POINT.y);
    expect(run.repaintCount()).toBe(repaints + 2);
  });

  test('a locked drawing still answers the pointer resting on it', () => {
    const told: Array<boolean | undefined> = [];
    const run = blockToolRun(hoverTrackingSpec(told));
    placeDrawing(run.tool);
    const [drawingId] = run.tool.drawings.drawingIds();
    expect(run.tool.drawings.setLocked(drawingId, true)).toBe(true);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);

    expect(told).toEqual([false, true]);
  });

  test('a tool that asks for no hover tracking asks its hit test nothing on a move', () => {
    const told: Array<boolean | undefined> = [];
    const run = blockToolRun(hitRecordingSpec(told));
    placeDrawing(run.tool);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);

    expect(told).toEqual([]);
  });
});
