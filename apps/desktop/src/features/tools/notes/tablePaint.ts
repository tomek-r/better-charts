import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingTextLook } from '../../chart/engine/tools/toolContract';
import { readFillStyle } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { readTextHAlign } from '../lines/lineSettings';
import { noteAnchorPoint } from './noteDrawing';
import { layoutTextBlock, paintTextBlock, type TextBlockBox } from './textBlock';
import { cellTextKey, readTableGrid, storedTableGrid, type TableCell, type TableGrid } from './tableGrid';
import { tableLayoutOf, type TableCellLayout, type TableEdge, type TableLayout } from './tableLayout';
import { readTextNoteLook } from './textNoteLayout';
import { TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The cell look and the painting of the Table tool: the text look its cells lay out in, its background,
 * its 1 px cell borders, the text or placeholder of every cell, the outline of the cell being edited and
 * the band along the edge the pointer rests on.
 */

/** How much padding a cell's text holds at either side and above it, in pane CSS px. */
const CELL_TEXT_PADDING_X = 9;
const CELL_TEXT_PADDING_Y = 8;

/** The width a cell's column spends around its wrapped text: its padding at both sides. */
const CELL_TEXT_WRAP_INSET = 2 * CELL_TEXT_PADDING_X;

/** The words an empty selected cell shows while no editor holds it. */
const TABLE_PLACEHOLDER = 'Add text';

/** The opacity an empty selected cell's placeholder is painted at. */
const TABLE_PLACEHOLDER_OPACITY = 0.5;

/** How thick a cell border is, in pane CSS px. */
const CELL_BORDER_WIDTH = 1;

/** How thick the outline of the cell being edited is, in pane CSS px. */
const EDITING_OUTLINE_WIDTH = 2;

/** How wide the band along the edge the pointer rests on is, in pane CSS px. */
const HOVER_BAND_WIDTH = 7;

/** The opacity the pointer-edge band is painted at, in percent. */
const HOVER_BAND_OPACITY_PERCENT = 20;

/** The pointer-edge band: the selection blue at 20% opacity. */
const HOVER_BAND_COLOR = withOpacityPercent(palette.selection, HOVER_BAND_OPACITY_PERCENT);

/** The shape of a hovered edge's part name: its kind, then its column or row counted from 1. */
const EDGE_PART_PATTERN = /^(column|row):(\d+)$/;

/** The input id of the hidden setting the table's grid is kept in, shared with its grid row. */
export const TABLE_GRID_INPUT_ID = 'grid';

/** The grid the settings keep, or the default grid while they hold no readable one. */
export function tableGridOf(settings: SettingValues): TableGrid {
  return readTableGrid(settings[TABLE_GRID_INPUT_ID]);
}

/** The settings with their grid replaced, every other value kept. */
export function settingsWithGrid(settings: SettingValues, grid: TableGrid): SettingValues {
  return { ...settings, [TABLE_GRID_INPUT_ID]: storedTableGrid(grid) };
}

/** The look a table's text lays out and paints in: the shared text rows in its cell padding. */
function tableLookOf(settings: SettingValues, wrapWidth?: number): ChartDrawingTextLook {
  return readTextNoteLook(settings, {
    paddingX: CELL_TEXT_PADDING_X,
    paddingY: CELL_TEXT_PADDING_Y,
    align: readTextHAlign(settings),
    placeholder: TABLE_PLACEHOLDER,
    ...(wrapWidth === undefined ? {} : { wrapWidth }),
  });
}

/** One table laid out at the point its anchor names, or null while the anchor is off the pane. */
export function tableLayoutAt(context: GeometricDrawingContext): TableLayout | null {
  const origin = noteAnchorPoint(context);
  if (origin === null) {
    return null;
  }
  return tableLayoutOf(tableGridOf(context.settings), origin, tableLookOf(context.settings));
}

/** The editor look of one cell at the given column width: the column less its padding, the row alignment. */
export function cellEditorLook(settings: SettingValues, columnWidth: number): ChartDrawingTextLook {
  return tableLookOf(settings, columnWidth - CELL_TEXT_WRAP_INSET);
}

/** The text a cell of a laid out table holds now. */
export function cellTextOf(layout: TableLayout, cell: TableCell): string {
  return layout.grid.cells[cell.row][cell.column];
}

/** Paints one table: its background, cell borders, cell text and placeholder, and the hovered edge. */
export function paintTable(
  canvas: CanvasRenderingContext2D,
  layout: TableLayout,
  context: GeometricDrawingContext,
): void {
  paintTableBackground(canvas, layout, context.settings);
  paintTableBorders(canvas, layout, context.settings);
  paintTableCells(canvas, layout, context);
  paintHoveredEdge(canvas, layout, context);
}

/** Fills the table box with its background while the Background row is on. */
function paintTableBackground(canvas: CanvasRenderingContext2D, layout: TableLayout, settings: SettingValues): void {
  const background = readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID);
  if (background.visible) {
    fillBox(canvas, layout.box, background.color);
  }
}

/** Draws the 1 px borders between and around the cells while the Border row is on. */
function paintTableBorders(canvas: CanvasRenderingContext2D, layout: TableLayout, settings: SettingValues): void {
  const border = readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID);
  if (!border.visible) {
    return;
  }
  canvas.save();
  canvas.strokeStyle = border.color;
  canvas.lineWidth = CELL_BORDER_WIDTH;
  canvas.beginPath();
  strokeGridLines(canvas, layout);
  canvas.stroke();
  canvas.restore();
}

/** Adds the table's column and row edges to the current path. */
function strokeGridLines(canvas: CanvasRenderingContext2D, layout: TableLayout): void {
  for (const x of layout.columnEdges) {
    canvas.moveTo(x, layout.box.y);
    canvas.lineTo(x, layout.box.y + layout.box.height);
  }
  for (const y of layout.rowEdges) {
    canvas.moveTo(layout.box.x, y);
    canvas.lineTo(layout.box.x + layout.box.width, y);
  }
}

/** Fills a box with one colour. */
function fillBox(canvas: CanvasRenderingContext2D, box: TextBlockBox, color: string): void {
  canvas.fillStyle = color;
  canvas.fillRect(box.x, box.y, box.width, box.height);
}

/** Narrows the current clip to a box, so nothing painted after it reaches past the box. */
function clipToBox(canvas: CanvasRenderingContext2D, box: TextBlockBox): void {
  canvas.beginPath();
  canvas.rect(box.x, box.y, box.width, box.height);
  canvas.clip();
}

/** Paints every cell's text, the placeholder of its empty selected cells, and its outline while edited. */
function paintTableCells(
  canvas: CanvasRenderingContext2D,
  layout: TableLayout,
  context: GeometricDrawingContext,
): void {
  for (const row of layout.cells) {
    for (const cell of row) {
      paintCell(canvas, layout, cell, context);
    }
  }
}

/** Paints one cell, leaving the text of the cell the editor holds to the editor. */
function paintCell(
  canvas: CanvasRenderingContext2D,
  layout: TableLayout,
  cell: TableCellLayout,
  context: GeometricDrawingContext,
): void {
  if (isEditingCell(context, cell)) {
    paintEditingOutline(canvas, cell.box);
    return;
  }
  if (cellTextOf(layout, cell) === '') {
    if (context.selected) {
      paintTableCellPlaceholder(canvas, layout, cell);
    }
    return;
  }
  paintTextBlock(canvas, cell.text, layout.look, cell.box, layout.look.color);
}

/** Whether the app's editor holds the text of this cell right now. */
function isEditingCell(context: GeometricDrawingContext, cell: TableCell): boolean {
  return context.isEditingTextKey?.(cellTextKey(cell)) === true;
}

/** Outlines the cell being edited 2 px in the selection blue, inside its box. */
function paintEditingOutline(canvas: CanvasRenderingContext2D, box: TextBlockBox): void {
  const inset = EDITING_OUTLINE_WIDTH / 2;
  canvas.save();
  canvas.strokeStyle = palette.selection;
  canvas.lineWidth = EDITING_OUTLINE_WIDTH;
  canvas.strokeRect(
    box.x + inset,
    box.y + inset,
    box.width - EDITING_OUTLINE_WIDTH,
    box.height - EDITING_OUTLINE_WIDTH,
  );
  canvas.restore();
}

/** Paints an empty selected cell's placeholder at half opacity, in the row's alignment, clipped to its cell. */
function paintTableCellPlaceholder(canvas: CanvasRenderingContext2D, layout: TableLayout, cell: TableCellLayout): void {
  const placeholder = layoutTextBlock(TABLE_PLACEHOLDER, {
    fontSize: layout.look.fontSize,
    bold: layout.look.bold,
    italic: layout.look.italic,
    paddingX: layout.look.paddingX,
    paddingY: layout.look.paddingY,
    align: layout.look.align,
    wrapWidth: cell.box.width - CELL_TEXT_WRAP_INSET,
  });
  canvas.save();
  canvas.globalAlpha = TABLE_PLACEHOLDER_OPACITY;
  clipToBox(canvas, cell.box);
  paintTextBlock(canvas, placeholder, layout.look, cell.box, layout.look.color);
  canvas.restore();
}

/** Paints the 7 px selection band along the edge the pointer rests on while the table is selected. */
function paintHoveredEdge(
  canvas: CanvasRenderingContext2D,
  layout: TableLayout,
  context: GeometricDrawingContext,
): void {
  if (!context.selected) {
    return;
  }
  const edge = edgeOfPart(layout, context.hoveredPart);
  if (edge !== null) {
    fillBox(canvas, edgeBandOf(layout, edge), HOVER_BAND_COLOR);
  }
}

/** The edge a part name stands for in a laid out table, or null while it names no edge of it. */
function edgeOfPart(layout: TableLayout, part: string | undefined): TableEdge | null {
  if (part === undefined) {
    return null;
  }
  const match = EDGE_PART_PATTERN.exec(part);
  if (match === null) {
    return null;
  }
  const edge: TableEdge = {
    kind: match[1] === 'column' ? 'column' : 'row',
    index: Number(match[2]) - 1,
  };
  const edgeCount = edge.kind === 'column' ? layout.grid.columns.length : layout.grid.rows.length;
  return edge.index >= 0 && edge.index < edgeCount ? edge : null;
}

/** The band a hovered edge highlights: a 7 px strip centred on the edge and as long as the table. */
function edgeBandOf(layout: TableLayout, edge: TableEdge): TextBlockBox {
  if (edge.kind === 'column') {
    return {
      x: layout.columnEdges[edge.index + 1] - HOVER_BAND_WIDTH / 2,
      y: layout.box.y,
      width: HOVER_BAND_WIDTH,
      height: layout.box.height,
    };
  }
  return {
    x: layout.box.x,
    y: layout.rowEdges[edge.index + 1] - HOVER_BAND_WIDTH / 2,
    width: layout.box.width,
    height: HOVER_BAND_WIDTH,
  };
}
