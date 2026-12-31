import { expect, test } from '@playwright/test';
import { settingInput } from '../src/features/chart/engine/settings/settingInputs';
import type {
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { TextHitBox } from '../src/features/tools/geometry/canvasDraw';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricTextBox,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../src/features/tools/geometry/pointDrawingTool';
import { boxHolds } from '../src/features/tools/notes/textBlock';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/** The id the test drawing's tool is registered under. */
const TOOL_ID = 'drawing-text-parts-test';
/** The settings key of the test drawing's own text, the one its `+ Add text` cue edits. */
const OWN_TEXT_KEY = 'text';
/** The settings row the test drawing declares that own text under. */
const OWN_TEXT_INPUT = settingInput('string', OWN_TEXT_KEY, 'Text', '');
/** How many anchors one test drawing holds, and how many presses place it. */
const ANCHOR_COUNT = 2;
/** What each anchor of the test drawing holds: one time and one price. */
const ANCHOR_KIND = 'timePrice' as const;
/** The settings key of the test drawing's second text, which is the part the pointer can rest on. */
const SECOND_TEXT_KEY = 'second-text';
/** The handle the test drawing offers, the one its first anchor drags. */
const HANDLE_ID = 'first-anchor';
/** The pane box of the `+ Add text` cue the test drawing reports while it is selected. */
const CUE_BOX: TextHitBox = { x: 40, y: 300, width: 60, height: 16 };
/** The pane box of the second text the test drawing paints, clear of that cue. */
const SECOND_TEXT_BOX: TextHitBox = { x: 300, y: 150, width: 80, height: 16 };
/** The pane box of the part the pointer can rest on, clear of both text boxes. */
const PART_BOX: TextHitBox = { x: 480, y: 180, width: 80, height: 40 };
/** The pane point of the press that places the first anchor. */
const FIRST_ANCHOR_POINT = { x: 100, y: 100 };
/** The pane point of the press that places the second anchor, which completes the drawing. */
const SECOND_ANCHOR_POINT = { x: 200, y: 100 };
/** The pane point on the second text box a press lands. */
const SECOND_TEXT_POINT = { x: 340, y: 158 };
/** The pane point on the cue a press lands. */
const CUE_POINT = { x: 70, y: 308 };
/** The pane point a pointer rests on the drawing's named part at. */
const PART_POINT = { x: 500, y: 200 };
/** The pane point a pointer rests on no part of the drawing at. */
const OFF_PART_POINT = { x: 520, y: 320 };
/** The second text of the test drawing, as its spec answers it under the pointer. */
const SECOND_TEXT: GeometricTextBox = {
  ...SECOND_TEXT_BOX,
  textKey: SECOND_TEXT_KEY,
  currentText: 'Second text',
};
/** The text the test drawing carries in the tool's own text setting, which the cue edits. */
const OWN_TEXT = 'Own text';

/** A canvas the test spec paints nothing on: the tool only saves, restores and draws its handles through it. */
const INERT_CANVAS = {
  save: () => undefined,
  restore: () => undefined,
  beginPath: () => undefined,
  arc: () => undefined,
  roundRect: () => undefined,
  fill: () => undefined,
  stroke: () => undefined,
} as unknown as CanvasRenderingContext2D;

/** The pane paint the test drawing reports its text boxes through, which the spec itself draws nothing on. */
const TEST_PAINT_TARGET = { context: INERT_CANVAS } as unknown as ChartDrawingPaintTarget;

/** One pane point, in CSS px. */
type PanePoint = { readonly x: number; readonly y: number };

/** A placed test drawing, its tool and everything the tool reported while the test drove it. */
interface TestDrawing {
  readonly tool: PointDrawingTool;
  readonly drawingId: string;
  /** The edits the tool asked the app for, in order. */
  readonly requests: readonly ChartDrawingTextEditRequest[];
  /** The part each paint of the test drawing was given, in order. */
  readonly paintedParts: ReadonlyArray<string | undefined>;
  repaintCount(): number;
  changeCount(): number;
}

/**
 * The spec of the test drawing: two anchors, one handle, a `+ Add text` cue and a second text of its own.
 * Its paint draws nothing; it reports the cue it offers and records the part the pointer rests on.
 */
function textPartsSpec(paintedParts: Array<string | undefined>, handleAt: PanePoint): GeometricToolSpec {
  return {
    toolId: TOOL_ID,
    pointCount: ANCHOR_COUNT,
    anchorKind: ANCHOR_KIND,
    rules: {
      inputs: [OWN_TEXT_INPUT],
      points: { min: ANCHOR_COUNT, max: ANCHOR_COUNT, anchor: ANCHOR_KIND },
    },
    paint: (_target, context) => {
      paintedParts.push(context.hoveredPart);
      if (context.selected && context.editingText !== true) {
        context.setTextHitBox?.(CUE_BOX);
      }
    },
    hitTest: () => true,
    handlesFor: () => [anchorDragHandle(HANDLE_ID, 0, handleAt)],
    textBoxAt: (x, y) => (boxHolds(SECOND_TEXT_BOX, x, y) ? SECOND_TEXT : null),
    hoverPartAt: (x, y) => (boxHolds(PART_BOX, x, y) ? SECOND_TEXT_KEY : null),
  };
}

/** Presses and releases one anchor of the placement, as a pointer does. */
function pressAt(tool: PointDrawingTool, { x, y }: PanePoint): void {
  expect(tool.pointerDown(x, y, 'startNewDrawing')).toBe(true);
  tool.pointerUp('released');
}

/**
 * Places one test drawing with two presses, selects it and paints it, so its cue and its text box are the ones
 * on offer: the handle sits on its first anchor unless the test puts it somewhere else, and the host locks every
 * drawing only when the test says so.
 */
function selectedTestDrawing(handleAt: PanePoint = FIRST_ANCHOR_POINT, drawingsLocked?: () => boolean): TestDrawing {
  const requests: ChartDrawingTextEditRequest[] = [];
  const paintedParts: Array<string | undefined> = [];
  let repaints = 0;
  let changes = 0;
  const host: ChartToolHost = {
    ...createPreviewToolHost(),
    ...(drawingsLocked === undefined ? {} : { drawingsLocked }),
    requestRepaint: () => {
      repaints += 1;
    },
    requestTextEdit: (request) => {
      requests.push(request);
    },
    drawingsChanged: () => {
      changes += 1;
    },
  };
  const TestTool = pointDrawingToolOf(textPartsSpec(paintedParts, handleAt));
  const tool = new TestTool(host);
  pressAt(tool, FIRST_ANCHOR_POINT);
  pressAt(tool, SECOND_ANCHOR_POINT);
  expect(tool.drawings.drawingIds()).toHaveLength(1);
  const [drawingId] = tool.drawings.drawingIds();
  tool.drawings.select(drawingId);
  tool.drawings.setSettings(drawingId, { [OWN_TEXT_KEY]: OWN_TEXT });
  tool.drawDrawing(TEST_PAINT_TARGET, drawingId);
  return { tool, drawingId, requests, paintedParts, repaintCount: () => repaints, changeCount: () => changes };
}

/** The part the test drawing's last paint was given. */
function paintedLast({ paintedParts }: TestDrawing): string | undefined {
  return paintedParts[paintedParts.length - 1];
}

/**
 * Paints the test drawing again once a pointer event has asked for one repaint, proving that repaint happened and
 * that the paint it asked for reports `hoveredPart`.
 */
function expectPaintedAfterOneRepaint(drawing: TestDrawing, repaintsBefore: number, hoveredPart: string): void {
  expect(drawing.repaintCount()).toBe(repaintsBefore + 1);
  drawing.tool.drawDrawing(TEST_PAINT_TARGET, drawing.drawingId);
  expect(paintedLast(drawing)).toBe(hoveredPart);
}

test.describe('a drawing that holds several texts', () => {
  test('a press on the second text asks for that text under its own key', () => {
    const { tool, requests } = selectedTestDrawing();
    expect(tool.pointerDown(SECOND_TEXT_POINT.x, SECOND_TEXT_POINT.y, 'editExistingDrawing')).toBe(true);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.textKey).toBe(SECOND_TEXT_KEY);
    expect(request.currentText).toBe(SECOND_TEXT.currentText);
    expect(request.singleLine).toBe(true);
    expect(request.x).toBe(SECOND_TEXT_BOX.x + SECOND_TEXT_BOX.width / 2);
    expect(request.y).toBe(SECOND_TEXT_BOX.y + SECOND_TEXT_BOX.height / 2);
  });

  test('a handle over a text box drags that handle instead of opening an editor', () => {
    const drawing = selectedTestDrawing(SECOND_TEXT_POINT);
    expect(drawing.tool.pointerDown(SECOND_TEXT_POINT.x, SECOND_TEXT_POINT.y, 'editExistingDrawing')).toBe(true);
    expect(drawing.requests).toHaveLength(0);
    expect(drawing.tool.pointerMove(SECOND_TEXT_POINT.x + 20, SECOND_TEXT_POINT.y + 20)).toBe(true);
    drawing.tool.pointerUp('released');
    expect(drawing.changeCount()).toBe(1);
  });

  test('a locked drawing asks for no edit at all', () => {
    const drawing = selectedTestDrawing();
    drawing.tool.drawings.setLocked(drawing.drawingId, true);
    expect(drawing.tool.pointerDown(SECOND_TEXT_POINT.x, SECOND_TEXT_POINT.y, 'editExistingDrawing')).toBe(false);
    expect(drawing.requests).toHaveLength(0);
  });

  test('the part the pointer rests on reaches the paint, repainting once per change', () => {
    const drawing = selectedTestDrawing();
    const before = drawing.repaintCount();
    drawing.tool.pointerHover(PART_POINT.x, PART_POINT.y);
    expectPaintedAfterOneRepaint(drawing, before, SECOND_TEXT_KEY);
    // A pointer resting on the same part again asks for no repaint.
    drawing.tool.pointerHover(PART_POINT.x, PART_POINT.y);
    expect(drawing.repaintCount()).toBe(before + 1);
    drawing.tool.pointerHover(OFF_PART_POINT.x, OFF_PART_POINT.y);
    expect(drawing.repaintCount()).toBe(before + 2);
    drawing.tool.drawDrawing(TEST_PAINT_TARGET, drawing.drawingId);
    expect(paintedLast(drawing)).toBeUndefined();
  });

  test('a pointer move onto the part paints it hovered, with no pointer hover', () => {
    const drawing = selectedTestDrawing();
    const before = drawing.repaintCount();
    expect(drawing.tool.pointerMove(PART_POINT.x, PART_POINT.y)).toBe(false);
    expectPaintedAfterOneRepaint(drawing, before, SECOND_TEXT_KEY);
    // A move that changes nothing the pointer rests on asks for no repaint.
    expect(drawing.tool.pointerMove(PART_POINT.x, PART_POINT.y)).toBe(false);
    expect(drawing.repaintCount()).toBe(before + 1);
  });

  test('the pointer leaving the pane drops a hovered handle and part, repainting once', () => {
    const drawing = selectedTestDrawing(PART_POINT);
    drawing.tool.pointerMove(PART_POINT.x, PART_POINT.y);
    const hovered = drawing.repaintCount();
    drawing.tool.pointerLeave();
    expect(drawing.repaintCount()).toBe(hovered + 1);
    drawing.tool.drawDrawing(TEST_PAINT_TARGET, drawing.drawingId);
    expect(paintedLast(drawing)).toBeUndefined();
    // The handle went with the part: a second leave has nothing left to paint away.
    drawing.tool.pointerLeave();
    expect(drawing.repaintCount()).toBe(hovered + 1);
  });

  test('the pointer leaving the pane drops the part it rested on', () => {
    const drawing = selectedTestDrawing();
    drawing.tool.pointerHover(PART_POINT.x, PART_POINT.y);
    const before = drawing.repaintCount();
    drawing.tool.pointerLeave();
    expect(drawing.repaintCount()).toBe(before + 1);
    drawing.tool.drawDrawing(TEST_PAINT_TARGET, drawing.drawingId);
    expect(paintedLast(drawing)).toBeUndefined();
  });

  test('a host that locks every drawing paints no hovered part', () => {
    const drawing = selectedTestDrawing(FIRST_ANCHOR_POINT, () => true);
    // A locked drawing still reads as hovered as a whole, so the pointer rests on it before it reaches the part.
    drawing.tool.pointerHover(OFF_PART_POINT.x, OFF_PART_POINT.y);
    const before = drawing.repaintCount();
    drawing.tool.pointerHover(PART_POINT.x, PART_POINT.y);
    expect(drawing.repaintCount()).toBe(before);
    drawing.tool.drawDrawing(TEST_PAINT_TARGET, drawing.drawingId);
    expect(paintedLast(drawing)).toBeUndefined();
  });

  test('the old cue still asks for the drawing text without a key of its own', () => {
    const { tool, requests } = selectedTestDrawing();
    expect(tool.pointerDown(CUE_POINT.x, CUE_POINT.y, 'editExistingDrawing')).toBe(true);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.currentText).toBe(OWN_TEXT);
    expect(request.textKey).toBeUndefined();
    expect(request.singleLine).toBeUndefined();
  });
});
