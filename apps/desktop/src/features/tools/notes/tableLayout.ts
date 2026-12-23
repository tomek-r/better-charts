import { measureTextWidth } from '../../chart/engine/text/textMeasure';
import type { ChartDrawingTextLook } from '../../chart/engine/tools/toolContract';
import { textFont } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import { boxHolds, layoutTextBlock, TEXT_LINE_HEIGHT, type TextBlockBox, type TextBlockLayout } from './textBlock';
import type { TableCell, TableGrid } from './tableGrid';

/**
 * The geometry of a table: where every column edge and every row edge stands, the box and wrapped text of
 * every cell, the cell and edge a pane point touches, and the grid a drag on an edge or a corner leaves.
 * A table's top left corner stands on its origin; a cell pads its text by 8 pane CSS px on every side and
 * is separated from its neighbours by 1 px borders.
 */

/** How far, in pane CSS px, a cell's text stands in from each of its sides. */
const CELL_PADDING = 8;

/** How thick, in pane CSS px, the border that separates a cell from its neighbours is. */
const CELL_BORDER = 1;

/** The width, in pane CSS px, a column spends on padding and borders around its text. */
const COLUMN_INSET = 2 * CELL_PADDING + 2 * CELL_BORDER;

/** The height, in pane CSS px, a row spends on padding and its border around its cells' text. */
const ROW_INSET = 2 * CELL_PADDING + CELL_BORDER;

/** The character whose width sets how narrow a column may stand. */
const NARROWEST_DIGIT = '0';

/** The corner opposite each corner of a table's box. */
const OPPOSITE_CORNER: Record<TableCorner, TableCorner> = {
  topLeft: 'bottomRight',
  topRight: 'bottomLeft',
  bottomLeft: 'topRight',
  bottomRight: 'topLeft',
};

/** The origin a grid is laid out at when only its laid out box is read. */
const ZERO_ORIGIN: PanePoint = { x: 0, y: 0 };

/** A corner of a table's box. */
export type TableCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

/** One cell of a table laid out in the pane: where it stands and the text it wraps into. */
export interface TableCellLayout extends TableCell {
  readonly box: TextBlockBox;
  readonly text: TextBlockLayout;
}

/** A table laid out in the pane: its grid, its origin and look, its edges, its box and its cells. */
export interface TableLayout {
  readonly grid: TableGrid;
  readonly origin: PanePoint;
  readonly look: ChartDrawingTextLook;
  /** The pane x of every column edge, from the table's left edge to its right edge. */
  readonly columnEdges: readonly number[];
  /** The pane y of every row edge, from the table's top edge to its bottom edge. */
  readonly rowEdges: readonly number[];
  readonly box: TextBlockBox;
  readonly cells: readonly (readonly TableCellLayout[])[];
}

/** The edge a pane point touches: the right edge of a column, or the bottom edge of a row. */
export interface TableEdge {
  readonly kind: 'column' | 'row';
  readonly index: number;
}

/** The grid and origin a corner drag leaves a table standing on. */
export interface DraggedTable {
  readonly grid: TableGrid;
  readonly origin: PanePoint;
}

/** The table a grid lays out at its origin, in the look its text takes. */
export function tableLayoutOf(grid: TableGrid, origin: PanePoint, look: ChartDrawingTextLook): TableLayout {
  const columnWidths = grid.columns.map((width) => Math.max(width, minimumColumnWidth(look)));
  const columnEdges = edgesFrom(origin.x, columnWidths);
  const textLayouts = textLayoutsOf(grid, columnWidths, look);
  const rowHeights = rowHeightsOf(grid, textLayouts, look);
  const rowEdges = edgesFrom(origin.y, rowHeights);
  const cells = cellsLayoutOf(textLayouts, columnEdges, rowEdges, columnWidths, rowHeights);
  return {
    grid,
    origin,
    look,
    columnEdges,
    rowEdges,
    box: {
      x: origin.x,
      y: origin.y,
      width: sumOf(columnWidths),
      height: sumOf(rowHeights),
    },
    cells,
  };
}

/** The wrapped text of every cell, at the width its column leaves inside its padding and borders. */
function textLayoutsOf(
  grid: TableGrid,
  columnWidths: readonly number[],
  look: ChartDrawingTextLook,
): readonly (readonly TextBlockLayout[])[] {
  return grid.cells.map((rowTexts) => rowTexts.map((text, column) => cellTextLayout(text, columnWidths[column], look)));
}

/** The text of one cell wrapped at the width its column leaves inside its padding and borders. */
function cellTextLayout(text: string, columnWidth: number, look: ChartDrawingTextLook): TextBlockLayout {
  return layoutTextBlock(text, {
    fontSize: look.fontSize,
    bold: look.bold,
    italic: look.italic,
    paddingX: 0,
    paddingY: 0,
    align: 'left',
    wrapWidth: columnWidth - COLUMN_INSET,
  });
}

/**
 * The height of every row: the larger of its stored height and what its highest cell needs, which is the
 * wrapped text's height plus its padding and border, and never less than one line needs.
 */
function rowHeightsOf(
  grid: TableGrid,
  textLayouts: readonly (readonly TextBlockLayout[])[],
  look: ChartDrawingTextLook,
): number[] {
  const minimumHeight = minimumRowHeight(look);
  return grid.rows.map((storedHeight, row) =>
    Math.max(storedHeight, minimumHeight, highestCellHeightOf(textLayouts[row])),
  );
}

/** The greatest height any cell of a row needs for its wrapped text, padding and border. */
function highestCellHeightOf(textLayouts: readonly TextBlockLayout[]): number {
  return textLayouts.reduce((highest, textLayout) => Math.max(highest, textLayout.height + ROW_INSET), 0);
}

/** The box and wrapped text of every cell at the edges of its row and column. */
function cellsLayoutOf(
  textLayouts: readonly (readonly TextBlockLayout[])[],
  columnEdges: readonly number[],
  rowEdges: readonly number[],
  columnWidths: readonly number[],
  rowHeights: readonly number[],
): readonly (readonly TableCellLayout[])[] {
  return textLayouts.map((rowTexts, row) =>
    rowTexts.map((text, column) => ({
      row,
      column,
      box: {
        x: columnEdges[column],
        y: rowEdges[row],
        width: columnWidths[column],
        height: rowHeights[row],
      },
      text,
    })),
  );
}

/** The pane positions of a list of sizes standing one after another from a start. */
function edgesFrom(start: number, sizes: readonly number[]): number[] {
  const edges = [start];
  let edge = start;
  for (const size of sizes) {
    edge += size;
    edges.push(edge);
  }
  return edges;
}

/** The size of every span between the edges of a list, from its first edge to its last. */
function sizesFromEdges(edges: readonly number[]): readonly number[] {
  const sizes: number[] = [];
  for (let index = 1; index < edges.length; index += 1) {
    sizes.push(edges[index] - edges[index - 1]);
  }
  return sizes;
}

/** The sum of a list of sizes. */
function sumOf(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** The least width a column may stand at: one zero of the font plus its padding and two borders. */
function minimumColumnWidth(look: ChartDrawingTextLook): number {
  const font = textFont(look.fontSize, look.bold, look.italic);
  return measureTextWidth(NARROWEST_DIGIT, font) + COLUMN_INSET;
}

/** The least height a row may stand at: one line of text plus its padding and border. */
function minimumRowHeight(look: ChartDrawingTextLook): number {
  return look.fontSize * TEXT_LINE_HEIGHT + ROW_INSET;
}

/** The cell a pane point lies in, its edges included, or null while it lies in no cell. */
export function cellAt(layout: TableLayout, x: number, y: number): TableCellLayout | null {
  for (const row of layout.cells) {
    for (const cell of row) {
      if (boxHolds(cell.box, x, y)) {
        return cell;
      }
    }
  }
  return null;
}

/** An edge a pane point is within reach of, with how far the point stands from it. */
interface EdgeCandidate {
  readonly edge: TableEdge;
  readonly distance: number;
}

/**
 * The inner, right or bottom edge a pane point is within reach of, or null while it is near none: the
 * nearest one when it is near both a column edge and a row edge.
 */
export function edgeAt(layout: TableLayout, x: number, y: number, reach: number): TableEdge | null {
  return nearestEdge(columnEdgeCandidate(layout, x, y, reach), rowEdgeCandidate(layout, x, y, reach));
}

/** The nearest column edge a pane point is within reach of, inside the table's height. */
function columnEdgeCandidate(layout: TableLayout, x: number, y: number, reach: number): EdgeCandidate | null {
  if (!withinSpan(layout.box.y, layout.box.height, y)) {
    return null;
  }
  return edgeCandidateOf(layout.columnEdges, x, reach, 'column');
}

/** The nearest row edge a pane point is within reach of, inside the table's width. */
function rowEdgeCandidate(layout: TableLayout, x: number, y: number, reach: number): EdgeCandidate | null {
  if (!withinSpan(layout.box.x, layout.box.width, x)) {
    return null;
  }
  return edgeCandidateOf(layout.rowEdges, y, reach, 'row');
}

/** Whether a coordinate lies between a start and its span's end, both included. */
function withinSpan(start: number, span: number, coordinate: number): boolean {
  return coordinate >= start && coordinate <= start + span;
}

/**
 * The nearest edge a coordinate is within reach of, skipping the first edge of the list, which stands at
 * the table's left or top and is no resize edge.
 */
function edgeCandidateOf(
  edges: readonly number[],
  coordinate: number,
  reach: number,
  kind: TableEdge['kind'],
): EdgeCandidate | null {
  let nearest: EdgeCandidate | null = null;
  for (let edgeIndex = 1; edgeIndex < edges.length; edgeIndex += 1) {
    const distance = Math.abs(coordinate - edges[edgeIndex]);
    if (distance <= reach && (nearest === null || distance < nearest.distance)) {
      nearest = { edge: { kind, index: edgeIndex - 1 }, distance };
    }
  }
  return nearest;
}

/** The nearer of a column edge candidate and a row edge candidate, a tie going to the column. */
function nearestEdge(column: EdgeCandidate | null, row: EdgeCandidate | null): TableEdge | null {
  if (column === null) {
    return row === null ? null : row.edge;
  }
  if (row === null) {
    return column.edge;
  }
  return column.distance <= row.distance ? column.edge : row.edge;
}

/**
 * The grid after dragging an edge to a pane point: a column's right edge sets its width to the point's
 * distance from the column's left edge, a row's bottom edge sets its height to the point's distance from
 * the row's top edge, each kept at its minimum and every other size as it was.
 */
export function withEdgeDragged(layout: TableLayout, edge: TableEdge, pointer: PanePoint): TableGrid {
  if (edge.kind === 'column') {
    const width = Math.max(pointer.x - layout.columnEdges[edge.index], minimumColumnWidth(layout.look));
    return { ...layout.grid, columns: withReplaced(layout.grid.columns, edge.index, width) };
  }
  const height = Math.max(pointer.y - layout.rowEdges[edge.index], minimumRowHeight(layout.look));
  return { ...layout.grid, rows: withReplaced(layout.grid.rows, edge.index, height) };
}

/** A list of sizes with the one at an index replaced and every other size kept as it was. */
function withReplaced(values: readonly number[], index: number, value: number): readonly number[] {
  return values.map((current, currentIndex) => (currentIndex === index ? value : current));
}

/**
 * The grid and origin after dragging a corner of the table to a pane point: every column is scaled by the
 * pointer's sideways distance from the opposite corner over the table's width at the start, every row by
 * its up and down distance over the table's height at the start, each kept at its minimum. A pointer on
 * or past the opposite corner counts as no distance. The opposite corner stays where it was painted, so
 * the origin follows the laid out box of the new grid, whose narrower columns may wrap their text into
 * more lines.
 */
export function withCornerDragged(layout: TableLayout, corner: TableCorner, pointer: PanePoint): DraggedTable {
  const opposite = cornerPointOf(layout.box, OPPOSITE_CORNER[corner]);
  const grid: TableGrid = {
    ...layout.grid,
    columns: scaledSizes(
      sizesFromEdges(layout.columnEdges),
      sidewaysDistance(corner, opposite, pointer) / layout.box.width,
      minimumColumnWidth(layout.look),
    ),
    rows: scaledSizes(
      sizesFromEdges(layout.rowEdges),
      verticalDistance(corner, opposite, pointer) / layout.box.height,
      minimumRowHeight(layout.look),
    ),
  };
  const laidOutBox = tableLayoutOf(grid, ZERO_ORIGIN, layout.look).box;
  return { grid, origin: originKeepingOpposite(corner, opposite, laidOutBox) };
}

/** The origin a box of a size stands on so that the corner opposite the dragged one stays in place. */
function originKeepingOpposite(corner: TableCorner, opposite: PanePoint, box: TextBlockBox): PanePoint {
  return {
    x: cornerStandsLeft(corner) ? opposite.x - box.width : opposite.x,
    y: cornerStandsTop(corner) ? opposite.y - box.height : opposite.y,
  };
}

/** The sizes a list takes on when scaled, each kept at its minimum. */
function scaledSizes(sizes: readonly number[], scale: number, minimumSize: number): readonly number[] {
  return sizes.map((size) => Math.max(size * scale, minimumSize));
}

/** How far a pointer stands sideways from the opposite corner, counting none on or past it. */
function sidewaysDistance(corner: TableCorner, opposite: PanePoint, pointer: PanePoint): number {
  const distance = cornerStandsLeft(corner) ? opposite.x - pointer.x : pointer.x - opposite.x;
  return Math.max(distance, 0);
}

/** How far a pointer stands up or down from the opposite corner, counting none on or past it. */
function verticalDistance(corner: TableCorner, opposite: PanePoint, pointer: PanePoint): number {
  const distance = cornerStandsTop(corner) ? opposite.y - pointer.y : pointer.y - opposite.y;
  return Math.max(distance, 0);
}

/** The pane point a corner of a box stands on. */
function cornerPointOf(box: TextBlockBox, corner: TableCorner): PanePoint {
  return {
    x: cornerStandsLeft(corner) ? box.x : box.x + box.width,
    y: cornerStandsTop(corner) ? box.y : box.y + box.height,
  };
}

/** Whether a corner stands on the left side of its box, rather than its right. */
function cornerStandsLeft(corner: TableCorner): boolean {
  return corner === 'topLeft' || corner === 'bottomLeft';
}

/** Whether a corner stands on the top side of its box, rather than its bottom. */
function cornerStandsTop(corner: TableCorner): boolean {
  return corner === 'topLeft' || corner === 'topRight';
}
