/**
 * Draws the footprint summary table in a pane of its own: a label column at the pane's left and one cell per visible
 * bar and shown row, each cell filled in the shade the direction of its figure gives.
 */

import type { SeriesRenderingTarget } from '../customBarRenderer';
import type { FootprintTableCell, FootprintTableColumn } from './footprintTable';
import { FootprintRenderCache, footprintFont } from './footprintRenderCache';
import { footprintCellBand, footprintRangeFromZero, footprintShadeColor, footprintTextColor } from './footprintShades';
import { FOOTPRINT_TABLE_ROW_LABELS, type FootprintTableRow } from './footprintTableRows';
import { footprintTextPadding, footprintTextSize } from './footprintTextSize';

/** The largest size the table's text is written in, in css px. */
export const TABLE_FONT_SIZE = 12;
/** The gap a cell keeps from its column's edges and from the rows above and below it, in css px. */
const CELL_GAP = 1;
/** The room a cell's text keeps from each side of its cell, in css px. */
const CELL_TEXT_INSET = 2;
/** The band a filled cell takes: the flat band footprintCellBand gives with the gradient off. */
const FLAT_BAND = footprintCellBand(0, footprintRangeFromZero(0), false);

/** What one paint of the table draws: its columns, its rows and how each of them is measured and shaded. */
export interface FootprintTablePaint {
  readonly columns: readonly FootprintTableColumn[];
  readonly rows: readonly FootprintTableRow[];
  readonly columnCentre: (index: number) => number | null;
  readonly columnWidth: number;
  readonly textColor: string;
  readonly buyShades: readonly string[];
  readonly sellShades: readonly string[];
}

/** The one text size, font and label padding a paint of the table writes in. */
interface TableText {
  readonly font: string;
  readonly labelPadding: number;
  readonly labelColumnWidth: number;
}

/** A pane's size in media px, as the renderer's media space states it. */
interface PaneSize {
  readonly width: number;
  readonly height: number;
}

/** What one paint of the table knows: the table, the pane's size, its text and the widths it measures texts with. */
interface TableDrawing {
  readonly table: FootprintTablePaint;
  readonly widths: FootprintRenderCache;
  readonly paneWidth: number;
  readonly paneHeight: number;
  readonly rowHeight: number;
  readonly text: TableText | null;
}

/** One cell's box in media px: the column and the row it stands in, less the gap around it. */
interface CellBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Draws the summary table, remembering the text widths it has already measured between paints. */
export class FootprintTablePainter {
  private readonly widths = new FootprintRenderCache();

  /** Paints `table` on the renderer's target in the pane's media space. */
  paint(target: SeriesRenderingTarget, table: FootprintTablePaint): void {
    if (table.rows.length === 0) {
      return;
    }
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      paintTable(context, drawingOf(context, table, mediaSize, this.widths));
      context.restore();
    });
  }
}

/** What one paint knows of the table and the pane it fills, with the text size the table writes at. */
function drawingOf(
  context: CanvasRenderingContext2D,
  table: FootprintTablePaint,
  paneSize: PaneSize,
  widths: FootprintRenderCache,
): TableDrawing {
  const rowHeight = paneSize.height / table.rows.length;
  return {
    table,
    widths,
    paneWidth: paneSize.width,
    paneHeight: paneSize.height,
    rowHeight,
    text: tableText(context, table.rows, rowHeight, widths),
  };
}

/** The text the whole table writes in, or nothing while its rows are too short for even the smallest size. */
function tableText(
  context: CanvasRenderingContext2D,
  rows: readonly FootprintTableRow[],
  rowHeight: number,
  widths: FootprintRenderCache,
): TableText | null {
  const measured = footprintTextSize(rowHeight - 2 * CELL_GAP);
  if (measured === null) {
    return null;
  }
  const size = Math.min(measured, TABLE_FONT_SIZE);
  const font = footprintFont(size);
  const labelPadding = footprintTextPadding(size);
  const labels = rows.map((row) => FOOTPRINT_TABLE_ROW_LABELS[row]);
  const widestLabel = Math.max(...labels.map((label) => widths.textWidth(context, font, label)));
  return { font, labelPadding, labelColumnWidth: widestLabel + 2 * labelPadding };
}

/** Paints the row labels, then the cells clipped to the right of the label column. */
function paintTable(context: CanvasRenderingContext2D, drawing: TableDrawing): void {
  const text = drawing.text;
  if (text !== null) {
    context.font = text.font;
    paintLabels(context, drawing, text);
  }
  clipToCells(context, drawing);
  paintCells(context, drawing);
}

/** Paints each shown row's label at the pane's left, vertically centred on its row. */
function paintLabels(context: CanvasRenderingContext2D, drawing: TableDrawing, text: TableText): void {
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillStyle = drawing.table.textColor;
  drawing.table.rows.forEach((row, rowIndex) => {
    context.fillText(FOOTPRINT_TABLE_ROW_LABELS[row], text.labelPadding, rowCentre(rowIndex, drawing));
  });
}

/** Clips the context to the right of the label column, so no cell runs under a label. */
function clipToCells(context: CanvasRenderingContext2D, drawing: TableDrawing): void {
  const left = drawing.text === null ? 0 : drawing.text.labelColumnWidth;
  context.beginPath();
  context.rect(left, 0, Math.max(0, drawing.paneWidth - left), drawing.paneHeight);
  context.clip();
}

/** Paints every column of the table. */
function paintCells(context: CanvasRenderingContext2D, drawing: TableDrawing): void {
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const column of drawing.table.columns) {
    paintColumn(context, column, drawing);
  }
}

/** Paints one column, or nothing while its bar has no footprint or no centre on screen. */
function paintColumn(context: CanvasRenderingContext2D, column: FootprintTableColumn, drawing: TableDrawing): void {
  const cells = column.cells;
  if (cells === null) {
    return;
  }
  const centre = drawing.table.columnCentre(column.index);
  if (centre === null) {
    return;
  }
  drawing.table.rows.forEach((row, rowIndex) => {
    paintCell(context, cells[row], centre, rowIndex, drawing);
  });
}

/** Paints one cell: its fill, then its centred text when the text fits inside the cell. */
function paintCell(
  context: CanvasRenderingContext2D,
  cell: FootprintTableCell,
  centre: number,
  rowIndex: number,
  drawing: TableDrawing,
): void {
  const box = cellBox(centre, rowIndex, drawing);
  if (box.width <= 0 || box.height <= 0) {
    return;
  }
  const fill = cellFill(cell.tone, drawing.table);
  if (fill !== null) {
    context.fillStyle = fill;
    context.fillRect(box.left, box.top, box.width, box.height);
  }
  const text = drawing.text;
  if (text === null) {
    return;
  }
  if (!cellHoldsText(context, cell.text, box.width, text, drawing.widths)) {
    return;
  }
  context.fillStyle = fill === null ? drawing.table.textColor : footprintTextColor();
  context.fillText(cell.text, centre, rowCentre(rowIndex, drawing));
}

/** The box of one cell: one column wide and one row high, inset by the gap around it. */
function cellBox(centre: number, rowIndex: number, drawing: TableDrawing): CellBox {
  return {
    left: centre - drawing.table.columnWidth / 2 + CELL_GAP,
    top: rowIndex * drawing.rowHeight + CELL_GAP,
    width: drawing.table.columnWidth - 2 * CELL_GAP,
    height: drawing.rowHeight - 2 * CELL_GAP,
  };
}

/** The fill of a cell whose figure points `tone`'s way, or nothing while it points neither way. */
function cellFill(tone: FootprintTableCell['tone'], table: FootprintTablePaint): string | null {
  if (tone === 'up') {
    return footprintShadeColor(table.buyShades, FLAT_BAND);
  }
  if (tone === 'down') {
    return footprintShadeColor(table.sellShades, FLAT_BAND);
  }
  return null;
}

/** Whether `text` fits a cell `cellWidth` media px wide, keeping the inset from both sides of it. */
function cellHoldsText(
  context: CanvasRenderingContext2D,
  text: string,
  cellWidth: number,
  style: TableText,
  widths: FootprintRenderCache,
): boolean {
  return widths.textWidth(context, style.font, text) <= cellWidth - 2 * CELL_TEXT_INSET;
}

/** The media y a row's centre stands at. */
function rowCentre(rowIndex: number, drawing: TableDrawing): number {
  return (rowIndex + 0.5) * drawing.rowHeight;
}
