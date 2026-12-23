import { palette } from '../../../shared/theme/palette';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, DrawingMenuCommand } from '../chartToolPlugin';
import { anchorFromPointer, screenPointOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { fillColorDef, TEXT_FONT_SIZE_OPTIONS, type TextHorizontalAlign } from '../geometry/lineSettingsSchemas';
import type { PanePoint } from '../geometry/lineGeometry';
import type {
  GeometricDrawingContext,
  GeometricGripResize,
  GeometricHandle,
  GeometricTextBlock,
} from '../geometry/pointDrawingTool';
import {
  LINE_ICON_FRAME,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_H_ALIGN_INPUT_ID,
} from '../lines/lineSettings';
import { NOTE_ANCHOR_KIND, notePluginOf } from './noteDrawing';
import {
  cellEditorLook,
  cellTextOf,
  paintTable,
  settingsWithGrid,
  TABLE_GRID_INPUT_ID,
  tableGridOf,
  tableLayoutAt,
} from './tablePaint';
import { boxHolds, type TextBlockBox } from './textBlock';
import {
  cellAt,
  edgeAt,
  withCornerDragged,
  withEdgeDragged,
  type TableCellLayout,
  type TableCorner,
  type TableEdge,
  type TableLayout,
} from './tableLayout';
import {
  cellOfTextKey,
  cellTextKey,
  defaultTableGrid,
  nextCell,
  storedTableGrid,
  withCellText,
  withColumnAdded,
  withColumnRemoved,
  withRowAdded,
  withRowRemoved,
  type TableCell,
  type TableGrid,
} from './tableGrid';
import { TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from './textNoteSettings';

/**
 * The Table tool: a grid of text cells whose top left corner is the drawing's one anchor, time and
 * price. The grid's sizes and texts live in one hidden setting, the cell look and painting in
 * `tablePaint`, and the edge and corner resizing in `tableLayout` and `tableGrid`.
 */

/** The text size a table starts at, in pane CSS px. */
const TABLE_FONT_SIZE = 14;

/** The horizontal alignment a table starts at. */
const TABLE_H_ALIGN_DEFAULT: TextHorizontalAlign = 'left';

/** How close, in pane CSS px, a pointer counts as resting on a resizable cell edge. */
const EDGE_REACH = 3.5;

/** The fewest columns and rows a table keeps when a remove command is offered. */
const MIN_COLUMN_COUNT = 2;
const MIN_ROW_COUNT = 2;

/** The corners of the table's box, in the order the resize handles are offered. */
const CORNERS: readonly TableCorner[] = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'];

/** The editor origin of a cell's block: its top left corner stays on the cell's top left corner. */
const CELL_ORIGIN = { x: 0, y: 0 } as const;

/** The input rows: the shared text colour, size and alignment ids, and the hidden grid. */
const TABLE_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'color', id: TEXT_COLOR_INPUT_ID, title: 'Text Color', defaultValue: palette.text },
  settingInput('int', TEXT_FONT_SIZE_INPUT_ID, 'Font Size', TABLE_FONT_SIZE, {
    options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
  }),
  settingInput('enum', TEXT_H_ALIGN_INPUT_ID, 'Horizontal Alignment', TABLE_H_ALIGN_DEFAULT, {
    options: [
      { value: 'left', title: 'Left' },
      { value: 'center', title: 'Center' },
      { value: 'right', title: 'Right' },
    ],
  }),
  settingInput('string', TABLE_GRID_INPUT_ID, 'Grid', storedTableGrid(defaultTableGrid()), { hidden: true }),
];

/** The Style tab rows of a table: its raised background and strong border, both on. */
const TABLE_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', palette.raised, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', palette.borderStrong, true),
];

/** The rounded frame and the two lines that split it into a 3 by 3 grid. */
const TABLE_ICON_FRAME_PATH =
  'M 6 3 H 18 A 3 3 0 0 1 21 6 V 18 A 3 3 0 0 1 18 21 H 6 A 3 3 0 0 1 3 18 V 6 A 3 3 0 0 1 6 3 Z';
const TABLE_ICON_GRID_PATH = 'M 9 3 V 21 M 15 3 V 21 M 3 9 H 21 M 3 15 H 21';

/** The icon: a 3 by 3 grid in a rounded frame filling the frame as the Comment icon does. */
const TABLE_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d={TABLE_ICON_FRAME_PATH} />
      <path d={TABLE_ICON_GRID_PATH} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The commands of the table's More menu, each acting on the cell the last edit named or the last one. */
const TABLE_MENU_COMMANDS: readonly DrawingMenuCommand[] = [
  {
    label: 'Add column to right',
    settingsAfter: (settings, textKey) =>
      settingsAfterMenu(settings, textKey, (grid, cell) => withColumnAdded(grid, cell?.column ?? null)),
  },
  {
    label: 'Add row below',
    settingsAfter: (settings, textKey) =>
      settingsAfterMenu(settings, textKey, (grid, cell) => withRowAdded(grid, cell?.row ?? null)),
  },
  {
    label: 'Remove column',
    settingsAfter: (settings, textKey) =>
      settingsAfterMenu(settings, textKey, (grid, cell) => withColumnRemoved(grid, cell?.column ?? null)),
    isAvailable: (settings) => tableGridOf(settings).columns.length >= MIN_COLUMN_COUNT,
  },
  {
    label: 'Remove row',
    settingsAfter: (settings, textKey) =>
      settingsAfterMenu(settings, textKey, (grid, cell) => withRowRemoved(grid, cell?.row ?? null)),
    isAvailable: (settings) => tableGridOf(settings).rows.length >= MIN_ROW_COUNT,
  },
];

/** The Table tool: one time-price anchor at the table's top left corner, with a text cell editor. */
export const tablePlugin = notePluginOf({
  id: 'table',
  label: 'Table',
  icon: TABLE_ICON,
  toolbarStyle: {
    fillColorId: TEXT_NOTE_BACKGROUND_STYLE_ID,
    textColorId: TEXT_COLOR_INPUT_ID,
  },
  inputs: TABLE_INPUTS,
  styles: TABLE_STYLES,
  menuCommands: TABLE_MENU_COMMANDS,
  textSettings: tableTextSettings,
  paint: paintTableDrawing,
  hitTest: hitTable,
  textBlockAt: tableTextBlockAt,
  nextTextBlock: tableNextTextBlock,
  gripAt: tableGripAt,
  hoverPartAt: tableHoverPartAt,
  handlesFor: tableHandles,
});

/** The cell the text key names, or null while it names no cell the grid holds. */
function cellInGridOf(grid: TableGrid, textKey: string | null): TableCell | null {
  if (textKey === null) {
    return null;
  }
  const cell = cellOfTextKey(textKey);
  if (cell === null || cell.row >= grid.rows.length || cell.column >= grid.columns.length) {
    return null;
  }
  return cell;
}

/** The settings a menu command leaves, applying its grid edit to the named cell or to the last one. */
function settingsAfterMenu(
  settings: SettingValues,
  textKey: string | null,
  edit: (grid: TableGrid, cell: TableCell | null) => TableGrid,
): SettingValues {
  const grid = tableGridOf(settings);
  return settingsWithGrid(settings, edit(grid, cellInGridOf(grid, textKey)));
}

/** Writes one cell's text into the grid the settings keep. */
function tableTextSettings(textKey: string, text: string, settings: SettingValues): SettingValues {
  const grid = tableGridOf(settings);
  const cell = cellInGridOf(grid, textKey);
  if (cell === null) {
    return settings;
  }
  return settingsWithGrid(settings, withCellText(grid, cell, text));
}

/** Whether a press at a point hits a table: anywhere in the box it paints, its edges included. */
function hitTable(x: number, y: number, context: GeometricDrawingContext): boolean {
  const layout = tableLayoutAt(context);
  return layout !== null && boxHolds(layout.box, x, y);
}

/** Paints the table at its anchor while the anchor stands on the pane. */
function paintTableDrawing(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const layout = tableLayoutAt(context);
  if (layout === null) {
    return;
  }
  paintTable(target.context, layout, context);
}

/** The block of the cell under a point: its box, text key, editor look and its top left corner as pivot. */
function tableTextBlockAt(x: number, y: number, context: GeometricDrawingContext): GeometricTextBlock | null {
  const layout = tableLayoutAt(context);
  if (layout === null) {
    return null;
  }
  const cell = cellAt(layout, x, y);
  return cell === null ? null : cellTextBlockOf(layout, cell, context.settings);
}

/** The editor block of one cell of a laid out table. */
function cellTextBlockOf(layout: TableLayout, cell: TableCellLayout, settings: SettingValues): GeometricTextBlock {
  return {
    box: cell.box,
    pivot: { x: cell.box.x, y: cell.box.y },
    origin: CELL_ORIGIN,
    look: cellEditorLook(settings, cell.box.width),
    text: cellTextOf(layout, cell),
    textKey: cellTextKey(cell),
  };
}

/** The block of the cell that follows or precedes the cell a text key names, going round at either end. */
function tableNextTextBlock(
  context: GeometricDrawingContext,
  textKey: string,
  step: 1 | -1,
): GeometricTextBlock | null {
  const cell = cellOfTextKey(textKey);
  const layout = tableLayoutAt(context);
  if (cell === null || layout === null) {
    return null;
  }
  const next = nextCell(layout.grid, cell, step);
  return cellTextBlockOf(layout, layout.cells[next.row][next.column], context.settings);
}

/** The edge name a part of the table is told by, its column or row counted from 1. */
function edgePart(edge: TableEdge): string {
  return `${edge.kind}:${edge.index + 1}`;
}

/** The edge a pointer at a point is within reach of, with the layout it belongs to. */
function tableEdgeAt(
  x: number,
  y: number,
  context: GeometricDrawingContext,
): { readonly layout: TableLayout; readonly edge: TableEdge } | null {
  const layout = tableLayoutAt(context);
  if (layout === null) {
    return null;
  }
  const edge = edgeAt(layout, x, y, EDGE_REACH);
  return edge === null ? null : { layout, edge };
}

/** The part name of the edge a pointer rests on, or null while it rests on none. */
function tableHoverPartAt(x: number, y: number, context: GeometricDrawingContext): string | null {
  const found = tableEdgeAt(x, y, context);
  return found === null ? null : edgePart(found.edge);
}

/** The grip a press grabs near an inner, right or bottom edge, resizing that column or row. */
function tableGripAt(x: number, y: number, context: GeometricDrawingContext): GeometricHandle | null {
  const found = tableEdgeAt(x, y, context);
  if (found === null) {
    return null;
  }
  return edgeHandle(found.layout, found.edge, x, y, context);
}

/** The grip handle of one resizable edge, standing on that edge at the pointer's other coordinate. */
function edgeHandle(
  layout: TableLayout,
  edge: TableEdge,
  x: number,
  y: number,
  context: GeometricDrawingContext,
): GeometricHandle {
  const point = edgePointOf(layout, edge, x, y);
  return {
    id: edgePart(edge),
    x: point.x,
    y: point.y,
    shape: 'square',
    onDrag: keepAnchors,
    resizeDrag: (pointer) => ({
      anchors: context.anchors,
      settings: settingsWithGrid(context.settings, withEdgeDragged(layout, edge, pointer)),
    }),
  };
}

/** The pane point on an edge at the pointer's other coordinate. */
function edgePointOf(layout: TableLayout, edge: TableEdge, x: number, y: number): PanePoint {
  if (edge.kind === 'column') {
    return { x: layout.columnEdges[edge.index + 1], y };
  }
  return { x, y: layout.rowEdges[edge.index + 1] };
}

/** The four circle handles on the corners of the table's box, each scaling its columns and rows. */
function tableHandles(context: GeometricDrawingContext): GeometricHandle[] {
  const layout = tableLayoutAt(context);
  if (layout === null) {
    return [];
  }
  return CORNERS.map((corner) => cornerHandle(layout, corner, context));
}

/** The circle handle of one corner of a laid out table. */
function cornerHandle(layout: TableLayout, corner: TableCorner, context: GeometricDrawingContext): GeometricHandle {
  const point = cornerPointOf(layout.box, corner);
  return {
    id: `corner:${corner}`,
    x: point.x,
    y: point.y,
    shape: 'circle',
    onDrag: keepAnchors,
    resizeDrag: (pointer) => resizeByCorner(layout, corner, pointer, context),
  };
}

/** The anchors a resizing handle keeps: its resizeDrag puts the table's change on them instead. */
function keepAnchors(startAnchors: readonly GeometricAnchor[]): GeometricAnchor[] {
  return [...startAnchors];
}

/** Whether a corner stands on the left side of its box, rather than its right. */
function cornerOnLeft(corner: TableCorner): boolean {
  return corner === 'topLeft' || corner === 'bottomLeft';
}

/** The pane point a corner of a box stands on. */
function cornerPointOf(box: TextBlockBox, corner: TableCorner): PanePoint {
  return {
    x: cornerOnLeft(corner) ? box.x : box.x + box.width,
    y: corner === 'topLeft' || corner === 'topRight' ? box.y : box.y + box.height,
  };
}

/**
 * The table a corner drag leaves: its grid and the anchor of its new origin, the point the drag puts the
 * table's top left corner on. Off the chart the anchor is unknown and the table stays as it is. On a
 * left corner the pointer is first moved onto the bar it names, so the time falls on a bar and the
 * corner opposite, the right edge, keeps its place.
 */
function resizeByCorner(
  layout: TableLayout,
  corner: TableCorner,
  pointer: PanePoint,
  context: GeometricDrawingContext,
): GeometricGripResize {
  const dragPointer = cornerOnLeft(corner) ? pointerOnBar(context.host, pointer) : pointer;
  const dragged = withCornerDragged(layout, corner, dragPointer);
  const anchor = anchorFromPointer(context.host, dragged.origin.x, dragged.origin.y, NOTE_ANCHOR_KIND);
  if (anchor === null) {
    return { anchors: context.anchors, settings: context.settings };
  }
  return { anchors: [anchor], settings: settingsWithGrid(context.settings, dragged.grid) };
}

/** A pointer whose sideways position is moved to the x the bar its time names stands at. */
function pointerOnBar(host: GeometricDrawingContext['host'], pointer: PanePoint): PanePoint {
  const anchor = anchorFromPointer(host, pointer.x, pointer.y, NOTE_ANCHOR_KIND);
  if (anchor === null) {
    return pointer;
  }
  const point = screenPointOf(host.geometry, anchor, NOTE_ANCHOR_KIND);
  return point === null ? pointer : { x: point.x, y: pointer.y };
}
