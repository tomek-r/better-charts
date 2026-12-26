import { expect, test } from '@playwright/test';
import type { ChartDrawingTextLook } from '../src/features/chart/engine/tools/toolContract';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  cellAt,
  edgeAt,
  tableLayoutOf,
  withCornerDragged,
  withEdgeDragged,
  type TableCorner,
  type TableLayout,
} from '../src/features/tools/notes/tableLayout';
import type { TableCell, TableGrid } from '../src/features/tools/notes/tableGrid';
import { TEXT_LINE_HEIGHT, type TextBlockBox } from '../src/features/tools/notes/textBlock';
import { TEXT_CHAR_WIDTH_PX, withMeasuringDocument } from './helpers/measuringDocument';

/** The font size the specs lay every table out in, in pane CSS px. */
const FONT_SIZE = 10;

/** The look the specs lay every table out in; the measuring document reads only its characters. */
const LOOK: ChartDrawingTextLook = {
  fontSize: FONT_SIZE,
  bold: false,
  italic: false,
  color: '#ffffff',
  paddingX: 9,
  paddingY: 8,
  align: 'left',
  placeholder: 'Add text',
};

/** How far, in pane CSS px, a cell pads its text on every side. */
const CELL_PADDING = 8;

/** How thick, in pane CSS px, the border between two cells is. */
const BORDER_WIDTH = 1;

/** The width, in pane CSS px, a column spends on its padding and borders around the text. */
const COLUMN_INSET = 2 * CELL_PADDING + 2 * BORDER_WIDTH;

/** The height, in pane CSS px, a row spends on its padding and border around the text. */
const ROW_INSET = 2 * CELL_PADDING + BORDER_WIDTH;

/** The least width a column may stand at: one zero of the font plus its padding and two borders. */
const MINIMUM_COLUMN_WIDTH = TEXT_CHAR_WIDTH_PX + COLUMN_INSET;

/** How tall, in pane CSS px, one line of the specs' text stands. */
const LINE_HEIGHT_PX = FONT_SIZE * TEXT_LINE_HEIGHT;

/** The least height a row may stand at: one line of text plus its padding and border. */
const MINIMUM_ROW_HEIGHT = LINE_HEIGHT_PX + ROW_INSET;

/** How near, in pane CSS px, a pane point is to an edge for it to touch that edge. */
const EDGE_REACH = 5;

/** The origin the cell and edge checks lay their table out at. */
const ZERO_ORIGIN: PanePoint = { x: 0, y: 0 };

/** The origin the corner and wrap drags start from. */
const START_ORIGIN: PanePoint = { x: 100, y: 200 };

/** A grid of the given column widths and row heights, with empty cells unless their texts are given. */
function gridOf(
  columns: readonly number[],
  rows: readonly number[],
  cells?: readonly (readonly string[])[],
): TableGrid {
  return {
    columns,
    rows,
    cells: cells ?? rows.map(() => columns.map(() => '')),
  };
}

/** A one-column, one-row grid holding one text. */
function oneCellGrid(width: number, height: number, text: string): TableGrid {
  return { columns: [width], rows: [height], cells: [[text]] };
}

/** The row and column of the cell a pane point touches, or null while it touches none. */
function cellPositionAt(layout: TableLayout, x: number, y: number): TableCell | null {
  const cell = cellAt(layout, x, y);
  return cell === null ? null : { row: cell.row, column: cell.column };
}

/** A table of two 100 px columns and two 100 px rows at START_ORIGIN. */
function squareTableLayout(): TableLayout {
  return tableLayoutOf(gridOf([100, 100], [100, 100]), START_ORIGIN, LOOK);
}

/** A corner drag of the square table, with the grid, origin and painted box it leaves. */
interface CornerDragCase {
  readonly corner: TableCorner;
  readonly pointer: PanePoint;
  readonly columns: readonly number[];
  readonly rows: readonly number[];
  readonly origin: PanePoint;
  readonly box: TextBlockBox;
}

const CORNER_DRAG_CASES: readonly CornerDragCase[] = [
  {
    corner: 'topLeft',
    pointer: { x: 200, y: 300 },
    columns: [50, 50],
    rows: [50, 50],
    origin: { x: 200, y: 300 },
    box: { x: 200, y: 300, width: 100, height: 100 },
  },
  {
    corner: 'topRight',
    pointer: { x: 250, y: 300 },
    columns: [75, 75],
    rows: [50, 50],
    origin: { x: 100, y: 300 },
    box: { x: 100, y: 300, width: 150, height: 100 },
  },
  {
    corner: 'bottomLeft',
    pointer: { x: 200, y: 300 },
    columns: [50, 50],
    rows: [50, 50],
    origin: { x: 200, y: 200 },
    box: { x: 200, y: 200, width: 100, height: 100 },
  },
  {
    corner: 'bottomRight',
    pointer: { x: 200, y: 300 },
    columns: [50, 50],
    rows: [50, 50],
    origin: { x: 100, y: 200 },
    box: { x: 100, y: 200, width: 100, height: 100 },
  },
];

test('scales columns and rows from each corner and keeps the opposite corner in place', () => {
  withMeasuringDocument(() => {
    const layout = squareTableLayout();
    for (const dragCase of CORNER_DRAG_CASES) {
      const dragged = withCornerDragged(layout, dragCase.corner, dragCase.pointer);
      expect(dragged.grid.columns).toStrictEqual(dragCase.columns);
      expect(dragged.grid.rows).toStrictEqual(dragCase.rows);
      expect(dragged.origin).toStrictEqual(dragCase.origin);
      expect(tableLayoutOf(dragged.grid, dragged.origin, LOOK).box).toStrictEqual(dragCase.box);
    }
  });
});

test('keeps every size at its minimum when a corner pointer stands on or past the opposite corner', () => {
  withMeasuringDocument(() => {
    const layout = squareTableLayout();
    const pointers: readonly PanePoint[] = [
      { x: START_ORIGIN.x, y: START_ORIGIN.y },
      { x: START_ORIGIN.x - 50, y: START_ORIGIN.y - 50 },
    ];
    for (const pointer of pointers) {
      const dragged = withCornerDragged(layout, 'bottomRight', pointer);
      expect(dragged.grid.columns).toStrictEqual([MINIMUM_COLUMN_WIDTH, MINIMUM_COLUMN_WIDTH]);
      expect(dragged.grid.rows).toStrictEqual([MINIMUM_ROW_HEIGHT, MINIMUM_ROW_HEIGHT]);
      expect(dragged.origin).toStrictEqual(START_ORIGIN);
    }
  });
});

test('lays short text out in one line and wraps longer text into more lines', () => {
  withMeasuringDocument(() => {
    const short = tableLayoutOf(oneCellGrid(100, 0, 'ab'), ZERO_ORIGIN, LOOK);
    expect(short.box.width).toBe(100);
    expect(short.box.height).toBe(MINIMUM_ROW_HEIGHT);
    const wrapped = tableLayoutOf(oneCellGrid(68, 0, 'aaaa aaaa'), ZERO_ORIGIN, LOOK);
    expect(wrapped.box.height).toBe(2 * LINE_HEIGHT_PX + ROW_INSET);
  });
});

test('keeps a stored row height below the text need at the need and above it at the stored height', () => {
  withMeasuringDocument(() => {
    const below = tableLayoutOf(oneCellGrid(68, 5, 'aaaa aaaa'), ZERO_ORIGIN, LOOK);
    expect(below.box.height).toBe(2 * LINE_HEIGHT_PX + ROW_INSET);
    const above = tableLayoutOf(oneCellGrid(68, 500, 'aaaa aaaa'), ZERO_ORIGIN, LOOK);
    expect(above.box.height).toBe(500);
  });
});

test('keeps a column at least one zero wide plus its padding and borders', () => {
  withMeasuringDocument(() => {
    const layout = tableLayoutOf(oneCellGrid(10, 0, 'ab'), ZERO_ORIGIN, LOOK);
    expect(layout.box.width).toBe(MINIMUM_COLUMN_WIDTH);
    expect(layout.columnEdges).toStrictEqual([0, MINIMUM_COLUMN_WIDTH]);
  });
});

test('drags a column edge to the pointer distance from its left edge, kept at the minimum', () => {
  withMeasuringDocument(() => {
    const layout = tableLayoutOf(gridOf([100, 100], [100]), ZERO_ORIGIN, LOOK);
    expect(withEdgeDragged(layout, { kind: 'column', index: 0 }, { x: 60, y: 0 }).columns).toStrictEqual([60, 100]);
    expect(withEdgeDragged(layout, { kind: 'column', index: 1 }, { x: 150, y: 0 }).columns).toStrictEqual([100, 50]);
    expect(withEdgeDragged(layout, { kind: 'column', index: 0 }, { x: -10, y: 0 }).columns).toStrictEqual([
      MINIMUM_COLUMN_WIDTH,
      100,
    ]);
  });
});

test('drags a row edge to the pointer distance from its top edge, kept at the minimum', () => {
  withMeasuringDocument(() => {
    const layout = tableLayoutOf(gridOf([100], [100, 100]), ZERO_ORIGIN, LOOK);
    expect(withEdgeDragged(layout, { kind: 'row', index: 0 }, { x: 0, y: 60 }).rows).toStrictEqual([60, 100]);
    expect(withEdgeDragged(layout, { kind: 'row', index: 1 }, { x: 0, y: 150 }).rows).toStrictEqual([100, 50]);
    expect(withEdgeDragged(layout, { kind: 'row', index: 0 }, { x: 0, y: -10 }).rows).toStrictEqual([
      MINIMUM_ROW_HEIGHT,
      100,
    ]);
  });
});

test('moves the origin with the laid out height when a corner drag wraps text into more lines', () => {
  withMeasuringDocument(() => {
    const start = tableLayoutOf(oneCellGrid(100, 10, 'aa bb cc'), START_ORIGIN, LOOK);
    expect(start.box.height).toBe(MINIMUM_ROW_HEIGHT);
    const opposite = { x: start.box.x + start.box.width, y: start.box.y + start.box.height };
    const wrappedRowHeight = 3 * LINE_HEIGHT_PX + ROW_INSET;
    const dragged = withCornerDragged(start, 'topLeft', { x: 150, y: START_ORIGIN.y });
    expect(dragged.grid.columns).toStrictEqual([50]);
    expect(dragged.grid.rows).toStrictEqual([start.box.height]);
    expect(dragged.origin).toStrictEqual({ x: 150, y: opposite.y - wrappedRowHeight });
    const laidOut = tableLayoutOf(dragged.grid, dragged.origin, LOOK);
    expect(laidOut.box).toStrictEqual({
      x: 150,
      y: opposite.y - wrappedRowHeight,
      width: 50,
      height: wrappedRowHeight,
    });
    expect(laidOut.box.x + laidOut.box.width).toBe(opposite.x);
    expect(laidOut.box.y + laidOut.box.height).toBe(opposite.y);
  });
});

test('finds the cell a pane point touches, its edges included', () => {
  withMeasuringDocument(() => {
    const layout = tableLayoutOf(gridOf([100, 100], [100, 100]), ZERO_ORIGIN, LOOK);
    expect(layout.cells[1][1].box).toStrictEqual({ x: 100, y: 100, width: 100, height: 100 });
    expect(cellPositionAt(layout, 0, 0)).toStrictEqual({ row: 0, column: 0 });
    expect(cellPositionAt(layout, 100, 100)).toStrictEqual({ row: 0, column: 0 });
    expect(cellPositionAt(layout, 101, 101)).toStrictEqual({ row: 1, column: 1 });
    expect(cellPositionAt(layout, 200, 200)).toStrictEqual({ row: 1, column: 1 });
    expect(cellPositionAt(layout, -1, 0)).toBe(null);
    expect(cellPositionAt(layout, 201, 0)).toBe(null);
  });
});

test('finds the nearest resize edge a pane point is within reach of', () => {
  withMeasuringDocument(() => {
    const layout = tableLayoutOf(gridOf([100, 100], [100, 100]), ZERO_ORIGIN, LOOK);
    expect(edgeAt(layout, 100, 30, EDGE_REACH)).toStrictEqual({ kind: 'column', index: 0 });
    expect(edgeAt(layout, 200, 30, EDGE_REACH)).toStrictEqual({ kind: 'column', index: 1 });
    expect(edgeAt(layout, 30, 100, EDGE_REACH)).toStrictEqual({ kind: 'row', index: 0 });
    expect(edgeAt(layout, 30, 200, EDGE_REACH)).toStrictEqual({ kind: 'row', index: 1 });
    expect(edgeAt(layout, 100, 100, EDGE_REACH)).toStrictEqual({ kind: 'column', index: 0 });
    expect(edgeAt(layout, 103, 102, EDGE_REACH)).toStrictEqual({ kind: 'row', index: 0 });
    expect(edgeAt(layout, 0, 30, EDGE_REACH)).toBe(null);
    expect(edgeAt(layout, 30, 0, EDGE_REACH)).toBe(null);
    expect(edgeAt(layout, 100 + EDGE_REACH + 1, 30, EDGE_REACH)).toBe(null);
    expect(edgeAt(layout, 100, 200 + EDGE_REACH + 1, EDGE_REACH)).toBe(null);
  });
});
