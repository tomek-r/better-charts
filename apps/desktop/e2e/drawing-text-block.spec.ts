import { expect, test } from '@playwright/test';
import { settingInput, type SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  type GeometricHandle,
  type GeometricTextBlock,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../src/features/tools/geometry/pointDrawingTool';
import type { TextBlockBox } from '../src/features/tools/notes/textBlock';
import { blockToolRun, blockToolSpec, placeAnchorAt, pressDrawingAt, TEXT_BLOCK_LOOK } from './helpers/blockTool';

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
/** The text the test drawing retrieves through its block. */
const BLOCK_TEXT = 'Note';
/** The text block every block test drawing reports. */
const TEXT_BLOCK: GeometricTextBlock = {
  box: BLOCK_BOX,
  pivot: BLOCK_PIVOT,
  origin: BLOCK_ORIGIN,
  look: TEXT_BLOCK_LOOK,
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

/** The test spec: one anchor, both settings inputs and, when asked for, the block and the settings handle. */
function testSpec(textBlockOf?: GeometricToolSpec['textBlockOf'], handle?: GeometricHandle): GeometricToolSpec {
  return blockToolSpec({
    toolId: TOOL_ID,
    anchorCount: ANCHOR_COUNT,
    anchorKind: ANCHOR_KIND,
    inputs: [TEXT_INPUT, SETTING_INPUT],
    ...(textBlockOf === undefined ? {} : { textBlockOf }),
    ...(handle === undefined ? {} : { handlesFor: () => [handle] }),
  });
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

/** The value the test setting holds on the one drawing the tool placed. */
function settingOf(tool: PointDrawingTool): unknown {
  const [entry] = tool.drawings.entries();
  return entry.settings[SETTING_KEY];
}

test.describe('a drawing with a text block', () => {
  test('placement asks the editor once with the block origin, look, text and pivot', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    expect(run.textEdits).toHaveLength(1);
    const [request] = run.textEdits;
    expect(request.toolId).toBe(TOOL_ID);
    expect(request.origin).toEqual(BLOCK_ORIGIN);
    expect(request.look).toEqual(TEXT_BLOCK_LOOK);
    expect(request.currentText).toBe(BLOCK_TEXT);
    expect(request.x).toBe(BLOCK_PIVOT.x);
    expect(request.y).toBe(BLOCK_PIVOT.y);
  });

  test('a still click inside the block asks the editor again', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    pressDrawingAt(run.tool, BLOCK_PIVOT);
    run.tool.pointerUp('released');
    expect(run.textEdits).toHaveLength(2);
    expect(run.textEdits[1]).toEqual(run.textEdits[0]);
  });

  test('a press that travels moves the drawing and asks nothing', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const before = JSON.stringify(run.tool.drawings.exportRecords());
    pressDrawingAt(run.tool, BLOCK_PIVOT);
    expect(run.tool.pointerMove(BLOCK_PIVOT.x + 20, BLOCK_PIVOT.y)).toBe(true);
    run.tool.pointerUp('released');
    expect(JSON.stringify(run.tool.drawings.exportRecords())).not.toBe(before);
    expect(run.textEdits).toHaveLength(1);
    expect(run.changeCount()).toBe(1);
  });

  test('a tool without a block asks nothing on placement', () => {
    const run = blockToolRun(testSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    expect(run.textEdits).toHaveLength(0);
  });

  test('a settings handle sets the setting and reports the change once', () => {
    const run = blockToolRun(testSpec(textBlockOf, SETTINGS_HANDLE));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    pressDrawingAt(run.tool, SETTINGS_HANDLE_POINT);
    expect(run.tool.pointerMove(SETTINGS_HANDLE_POINT.x, SETTINGS_HANDLE_POINT.y + 20)).toBe(true);
    expect(run.changeCount()).toBe(0);
    run.tool.pointerUp('released');
    expect(settingOf(run.tool)).toBe(CHANGED_SETTINGS[SETTING_KEY]);
    expect(run.changeCount()).toBe(1);
    expect(run.textEdits).toHaveLength(1);
  });

  test('a cancelled settings drag puts the starting setting back', () => {
    const run = blockToolRun(testSpec(textBlockOf, SETTINGS_HANDLE));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const start = settingOf(run.tool);
    pressDrawingAt(run.tool, SETTINGS_HANDLE_POINT);
    expect(run.tool.pointerMove(SETTINGS_HANDLE_POINT.x, SETTINGS_HANDLE_POINT.y + 20)).toBe(true);
    expect(settingOf(run.tool)).toBe(CHANGED_SETTINGS[SETTING_KEY]);
    run.tool.pointerUp('cancelled');
    expect(settingOf(run.tool)).toBe(start);
    expect(run.changeCount()).toBe(0);
  });

  test('a locked drawing opens no editor on a click', () => {
    const run = blockToolRun(testSpec(textBlockOf));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    run.tool.drawings.setLocked(drawingId, true);
    expect(run.tool.pointerDown(BLOCK_PIVOT.x, BLOCK_PIVOT.y, 'editExistingDrawing')).toBe(false);
    run.tool.pointerUp('released');
    expect(run.textEdits).toHaveLength(1);
  });
});

test.describe('a drawing whose tool keeps which of its drawings the pointer rests on', () => {
  test('the pointer resting on a drawing is told to it as hovered, and off it once it leaves', () => {
    const told: Array<boolean | undefined> = [];
    const run = blockToolRun(hoverTrackingSpec(told));
    placeAnchorAt(run.tool, PLACEMENT_POINT);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(CLEAR_POINT.x, CLEAR_POINT.y);

    expect(told).toEqual([false, true, true]);
  });

  test('the tool repaints when the drawing the pointer rests on changes, and not while it stays', () => {
    const run = blockToolRun(hoverTrackingSpec([]));
    placeAnchorAt(run.tool, PLACEMENT_POINT);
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
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    expect(run.tool.drawings.setLocked(drawingId, true)).toBe(true);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);
    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);

    expect(told).toEqual([false, true]);
  });

  test('a tool that asks for no hover tracking asks its hit test nothing on a move', () => {
    const told: Array<boolean | undefined> = [];
    const run = blockToolRun(hitRecordingSpec(told));
    placeAnchorAt(run.tool, PLACEMENT_POINT);

    run.tool.pointerMove(HOVER_POINT.x, HOVER_POINT.y);

    expect(told).toEqual([]);
  });
});
