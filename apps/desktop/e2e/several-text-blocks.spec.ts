import { expect, test } from '@playwright/test';
import { settingInput, type SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBlock,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../src/features/tools/geometry/pointDrawingTool';
import { boxHolds, type TextBlockBox } from '../src/features/tools/notes/textBlock';
import { blockToolRun, blockToolSpec, placeAnchorAt, pressDrawingAt, TEXT_BLOCK_LOOK } from './helpers/blockTool';

/** The id the several-blocks test tool is registered under. */
const TOOL_ID = 'several-text-blocks-test';
/** The anchors one test drawing holds, and the presses that place it. */
const ANCHOR_COUNT = 1;
/** The anchor kind every test drawing's anchor holds. */
const ANCHOR_KIND = 'timePrice' as const;
/** The pane point of the press that places a test drawing, clear of its blocks. */
const PLACEMENT_POINT: PanePoint = { x: 20, y: 200 };
/** The settings key each cell's text lives under. */
const CELL_A_KEY = 'cellA';
const CELL_B_KEY = 'cellB';
/** The size and top of the two cell boxes, in pane CSS px. */
const CELL_WIDTH = 40;
const CELL_HEIGHT = 24;
const CELL_Y = 60;
/** The left edge of each cell's box. */
const CELL_A_X = 0;
const CELL_B_X = 60;
/** The settings key a grip or a painted handle resizes the drawing through. */
const WIDTH_KEY = 'width';
/** The inputs every test drawing declares: one text per cell and the width a grip drag writes. */
const CELL_A_INPUT = settingInput('string', CELL_A_KEY, 'Cell A', 'a');
const CELL_B_INPUT = settingInput('string', CELL_B_KEY, 'Cell B', 'b');
const WIDTH_INPUT = settingInput('float', WIDTH_KEY, 'Width', 80);
const TABLE_INPUTS = [CELL_A_INPUT, CELL_B_INPUT, WIDTH_INPUT];
/** The fraction of the editor's own width and height that stays on a block's pivot. */
const BLOCK_ORIGIN = { x: 0.25, y: 0.5 };
/** One cell of the test drawing: the key its text lives under, the box it covers and the editor's pivot. */
interface CellDefinition {
  readonly textKey: string;
  readonly box: TextBlockBox;
  readonly pivot: PanePoint;
}

/** A cell whose box stands at that left edge, centred on that pane x. */
function cellAt(textKey: string, left: number): CellDefinition {
  return {
    textKey,
    box: { x: left, y: CELL_Y, width: CELL_WIDTH, height: CELL_HEIGHT },
    pivot: { x: left + CELL_WIDTH / 2, y: CELL_Y + CELL_HEIGHT / 2 },
  };
}

/** The two cells every test drawing holds. */
const CELL_A = cellAt(CELL_A_KEY, CELL_A_X);
const CELL_B = cellAt(CELL_B_KEY, CELL_B_X);
const CELLS: readonly CellDefinition[] = [CELL_A, CELL_B];
/** The spot inside cell A's box where a grip sits, which no painted handle covers. */
const GRIP_POINT: PanePoint = { x: 34, y: 64 };
/** How close a press must be to the grip's centre to grab it, in pane CSS px. */
const GRIP_HIT_RADIUS_PX = 7;
/** Where the grip's drag takes the pointer: far enough to move both the width and the anchor prices. */
const GRIP_TARGET: PanePoint = { x: GRIP_POINT.x + 15, y: GRIP_POINT.y + 20 };
/** The id the grip's handle carries. */
const GRIP_ID = 'resize';
/** How far a press inside a text block travels before it drags the drawing instead of editing it. */
const BLOCK_DRAG_TRAVEL_PX = 20;
/** The width a painted handle sets, which tells its drag from the grip's. */
const PAINTED_WIDTH = 999;

/** A painted handle at that spot that writes the width instead of resizing. */
function paintedHandleAt(point: PanePoint): GeometricHandle {
  return {
    id: 'painted',
    x: point.x,
    y: point.y,
    shape: 'circle',
    onDrag: (startAnchors) => [...startAnchors],
    settingsDrag: () => ({ [WIDTH_KEY]: PAINTED_WIDTH }),
  };
}

/** The painted handle under the grip's spot. */
const PAINTED_HANDLE: GeometricHandle = paintedHandleAt(GRIP_POINT);
/** The body the handle-and-grip case paints: the two cells standing side by side, in pane CSS px. */
const TABLE_BODY_BOX: TextBlockBox = {
  x: CELL_A_X,
  y: CELL_Y,
  width: CELL_B_X + CELL_WIDTH - CELL_A_X,
  height: CELL_HEIGHT,
};
/** Where the painted handle of the handle-and-grip case sits: on the body's right edge, mid-height. */
const EDGE_HANDLE_CENTRE: PanePoint = {
  x: TABLE_BODY_BOX.x + TABLE_BODY_BOX.width,
  y: CELL_Y + CELL_HEIGHT / 2,
};
/** How far onto a painted handle's outer half a press sits, in pane CSS px. */
const HANDLE_OUTER_OFFSET_PX = 3;
/** The spot on the outer half of that painted handle, outside the body. */
const HANDLE_OUTER_POINT: PanePoint = {
  x: EDGE_HANDLE_CENTRE.x + HANDLE_OUTER_OFFSET_PX,
  y: EDGE_HANDLE_CENTRE.y,
};
/** How far past the body edge the handle-and-grip case's grip sits, in pane CSS px. */
const OUTSIDE_GRIP_OFFSET_PX = 20;
/** The spot on the grip outside the body. */
const OUTSIDE_GRIP_POINT: PanePoint = {
  x: EDGE_HANDLE_CENTRE.x + OUTSIDE_GRIP_OFFSET_PX,
  y: EDGE_HANDLE_CENTRE.y,
};

/** What a case asks the test spec for beyond its two cells. */
interface TableToolParts {
  /** Asks for a grip inside cell A's box, told each time a press asks the spec for it. */
  readonly grip?: { readonly onAsked?: () => void };
}

/** The anchors and settings the one drawing the tool placed holds now. */
interface DrawingState {
  readonly anchors: readonly GeometricAnchor[];
  readonly settings: SettingValues;
}

/** The block one cell shows: its box, pivot, look and the text its own settings key holds. */
function blockOf(cell: CellDefinition, context: GeometricDrawingContext): GeometricTextBlock {
  return {
    box: cell.box,
    pivot: cell.pivot,
    origin: BLOCK_ORIGIN,
    look: TEXT_BLOCK_LOOK,
    text: String(context.settings[cell.textKey] ?? ''),
    textKey: cell.textKey,
  };
}

/** The block under the spot, as a cell table answers it: the cell whose box holds the spot. */
function textBlockAt(x: number, y: number, context: GeometricDrawingContext): GeometricTextBlock | null {
  const cell = CELLS.find((candidate) => boxHolds(candidate.box, x, y));
  return cell === undefined ? null : blockOf(cell, context);
}

/** The block one step from the named key: the next cell for 1 and the previous one for -1. */
function nextTextBlock(context: GeometricDrawingContext, textKey: string, step: 1 | -1): GeometricTextBlock | null {
  const index = CELLS.findIndex((cell) => cell.textKey === textKey);
  if (index < 0) {
    return null;
  }
  const cell = CELLS[index + step];
  return cell === undefined ? null : blockOf(cell, context);
}

/** One anchor with its price moved by that shift, which leaves a time-only anchor where it is. */
function anchorWithShiftedPrice(anchor: GeometricAnchor, priceShift: number): GeometricAnchor {
  return 'price' in anchor ? { ...anchor, price: anchor.price + priceShift } : anchor;
}

/** A grip at that spot that resizes the drawing: it sets the width and every anchor's price at once. */
function gripHandleOf(point: PanePoint, context: GeometricDrawingContext): GeometricHandle {
  return {
    id: GRIP_ID,
    x: point.x,
    y: point.y,
    shape: 'square',
    onDrag: (startAnchors) => [...startAnchors],
    resizeDrag: (pointer) => ({
      anchors: context.anchors.map((anchor) => anchorWithShiftedPrice(anchor, pointer.y - point.y)),
      settings: { [WIDTH_KEY]: pointer.x },
    }),
  };
}

/** The spec's grip around a point: only a press within the hit radius grabs it, and every ask reaches the case. */
function gripAtOf(point: PanePoint, onAsked?: () => void): NonNullable<GeometricToolSpec['gripAt']> {
  return (x, y, context) => {
    if (Math.hypot(point.x - x, point.y - y) > GRIP_HIT_RADIUS_PX) {
      return null;
    }
    onAsked?.();
    return gripHandleOf(point, context);
  };
}

/** The test spec: one anchor, the cells' settings and, when asked for, the grip. */
function tableSpec(parts: TableToolParts = {}): GeometricToolSpec {
  return blockToolSpec({
    toolId: TOOL_ID,
    anchorCount: ANCHOR_COUNT,
    anchorKind: ANCHOR_KIND,
    inputs: TABLE_INPUTS,
    textBlockAt,
    nextTextBlock,
    ...(parts.grip === undefined ? {} : { gripAt: gripAtOf(GRIP_POINT, parts.grip.onAsked) }),
  });
}

/** The table's body at a spot: the two cell boxes standing side by side. */
function tableBodyHitTest(x: number, y: number): boolean {
  return boxHolds(TABLE_BODY_BOX, x, y);
}

/** The spec of the handle-and-grip case: the cells' body, a painted handle on its edge and a grip outside it. */
function handleAndGripSpec(): GeometricToolSpec {
  return {
    ...tableSpec(),
    hitTest: tableBodyHitTest,
    handlesFor: () => [paintedHandleAt(EDGE_HANDLE_CENTRE)],
    gripAt: gripAtOf(OUTSIDE_GRIP_POINT),
  };
}

/** The anchors and settings the one drawing the tool placed holds now. */
function drawingStateOf(tool: PointDrawingTool): DrawingState {
  const [entry] = tool.drawings.entries();
  return { anchors: entry.drawing.anchors(), settings: entry.settings };
}

/** Whether the drawing the collection keeps under that id contains the spot. */
function drawingContainsAt(tool: PointDrawingTool, drawingId: string, point: PanePoint): boolean {
  const entry = tool.drawings.entries().find((candidate) => candidate.id === drawingId);
  if (entry === undefined) {
    throw new Error(`the tool holds no drawing ${drawingId}`);
  }
  return entry.drawing.contains(point.x, point.y);
}

/** Whether that drawing contains the spot on the handle's outer half and the spot on the grip outside the body. */
function handleAndGripContainment(tool: PointDrawingTool, drawingId: string): readonly boolean[] {
  return [HANDLE_OUTER_POINT, OUTSIDE_GRIP_POINT].map((point) => drawingContainsAt(tool, drawingId, point));
}

/** A placed drawing whose grip the case pressed and dragged to the target, and the state before that drag. */
interface GripDrag {
  readonly run: ReturnType<typeof blockToolRun>;
  readonly start: DrawingState;
}

/** Places the spec's drawing, presses its grip and drags the pointer to the target for the case to release. */
function gripDragToTarget(spec: GeometricToolSpec): GripDrag {
  const run = blockToolRun(spec);
  placeAnchorAt(run.tool, PLACEMENT_POINT);
  const start = drawingStateOf(run.tool);
  pressDrawingAt(run.tool, GRIP_POINT);
  expect(run.tool.pointerMove(GRIP_TARGET.x, GRIP_TARGET.y)).toBe(true);
  return { run, start };
}

test.describe('a drawing that holds several text blocks', () => {
  test('placement opens no editor while the spec names only a block at a spot', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    expect(run.textEdits).toHaveLength(0);
  });

  test('a still click on each block opens the editor on that block', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    for (const cell of CELLS) {
      pressDrawingAt(run.tool, cell.pivot);
      run.tool.pointerUp('released');
    }
    expect(run.textEdits.map((request) => request.textKey)).toEqual([CELL_A_KEY, CELL_B_KEY]);
    expect(run.textEdits.map((request) => request.x)).toEqual([CELL_A.pivot.x, CELL_B.pivot.x]);
    expect(run.textEdits.map((request) => request.y)).toEqual([CELL_A.pivot.y, CELL_B.pivot.y]);
  });

  test('a drag from a block moves the drawing and opens no editor', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const before = JSON.stringify(run.tool.drawings.exportRecords());
    pressDrawingAt(run.tool, CELL_A.pivot);
    const dragTarget = { x: CELL_A.pivot.x + BLOCK_DRAG_TRAVEL_PX, y: CELL_A.pivot.y };
    expect(run.tool.pointerMove(dragTarget.x, dragTarget.y)).toBe(true);
    run.tool.pointerUp('released');
    expect(JSON.stringify(run.tool.drawings.exportRecords())).not.toBe(before);
    expect(run.textEdits).toHaveLength(0);
    expect(run.changeCount()).toBe(1);
  });

  test('a grip drag sets anchors and settings at once and reports the change', () => {
    const { run, start } = gripDragToTarget(tableSpec({ grip: {} }));
    run.tool.pointerUp('released');
    const after = drawingStateOf(run.tool);
    expect(after.anchors).not.toEqual(start.anchors);
    expect(after.settings[WIDTH_KEY]).toBe(GRIP_TARGET.x);
    expect(run.changeCount()).toBe(1);
    expect(run.textEdits).toHaveLength(0);
  });

  test('a cancelled grip drag puts anchors and settings back and reports nothing', () => {
    const { run, start } = gripDragToTarget(tableSpec({ grip: {} }));
    expect(drawingStateOf(run.tool).settings[WIDTH_KEY]).toBe(GRIP_TARGET.x);
    run.tool.pointerUp('cancelled');
    expect(drawingStateOf(run.tool)).toEqual(start);
    expect(run.changeCount()).toBe(0);
  });

  test('a painted handle under the press wins over a grip there', () => {
    let gripAsked = 0;
    const spec: GeometricToolSpec = {
      ...tableSpec({
        grip: {
          onAsked: () => {
            gripAsked += 1;
          },
        },
      }),
      handlesFor: () => [PAINTED_HANDLE],
    };
    const { run, start } = gripDragToTarget(spec);
    run.tool.pointerUp('released');
    const after = drawingStateOf(run.tool);
    expect(after.anchors).toEqual(start.anchors);
    expect(after.settings[WIDTH_KEY]).toBe(PAINTED_WIDTH);
    expect(run.changeCount()).toBe(1);
    expect(gripAsked).toBe(0);
  });

  test('a spot on the outer half of a handle or on a grip outside the body belongs to the selected drawing', () => {
    const run = blockToolRun(handleAndGripSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    expect(handleAndGripContainment(run.tool, drawingId)).toEqual([true, true]);
  });

  test('a handle or grip belongs to nothing while its drawing is not selected', () => {
    const run = blockToolRun(handleAndGripSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    expect(handleAndGripContainment(run.tool, drawingId)).toEqual([false, false]);
  });

  test('a handle or grip belongs to nothing while its drawing is locked', () => {
    const run = blockToolRun(handleAndGripSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    expect(run.tool.drawings.setLocked(drawingId, true)).toBe(true);
    expect(handleAndGripContainment(run.tool, drawingId)).toEqual([false, false]);
  });

  test('the next block walks forward and back and stops at either end', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    run.tool.editNextText(drawingId, CELL_A_KEY, 1);
    run.tool.editNextText(drawingId, CELL_B_KEY, -1);
    run.tool.editNextText(drawingId, CELL_B_KEY, 1);
    expect(run.textEdits.map((request) => request.textKey)).toEqual([CELL_B_KEY, CELL_A_KEY]);
    expect(run.textEdits.map((request) => request.x)).toEqual([CELL_B.pivot.x, CELL_A.pivot.x]);
  });

  test('a locked drawing opens no editor on a click and walks no block', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    expect(run.tool.drawings.setLocked(drawingId, true)).toBe(true);
    expect(run.tool.pointerDown(CELL_A.pivot.x, CELL_A.pivot.y, 'editExistingDrawing')).toBe(false);
    run.tool.pointerUp('released');
    run.tool.editNextText(drawingId, CELL_A_KEY, 1);
    expect(run.textEdits).toHaveLength(0);
  });

  test('an unknown or hidden drawing walks no block', () => {
    const run = blockToolRun(tableSpec());
    placeAnchorAt(run.tool, PLACEMENT_POINT);
    const [drawingId] = run.tool.drawings.drawingIds();
    run.tool.editNextText('no-such-drawing', CELL_A_KEY, 1);
    expect(run.tool.drawings.setVisible(drawingId, false)).toBe(true);
    run.tool.editNextText(drawingId, CELL_A_KEY, 1);
    expect(run.textEdits).toHaveLength(0);
  });
});
