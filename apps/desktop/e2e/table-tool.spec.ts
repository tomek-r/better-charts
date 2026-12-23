import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type {
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
} from '../src/features/chart/engine/tools/toolContract';
import type { DrawingMenuCommand } from '../src/features/tools/chartToolPlugin';
import {
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_H_ALIGN_INPUT_ID,
} from '../src/features/tools/lines/lineSettings';
import {
  cellTextKey,
  defaultTableGrid,
  readTableGrid,
  storedTableGrid,
  withCellText,
  withColumnAdded,
  withColumnRemoved,
  withRowAdded,
  withRowRemoved,
  type TableCell,
  type TableGrid,
} from '../src/features/tools/notes/tableGrid';
import { tablePlugin } from '../src/features/tools/notes/tablePlugin';
import { palette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { withMeasuringDocument } from './helpers/measuringDocument';
import {
  addSpots,
  DRAG_TRAVEL,
  dragNote,
  expectNotePointsAt,
  noteToolOn,
  stillPressNote,
  type NoteTool,
  type PreviewHost,
} from './helpers/noteDesk';
import {
  clickPane,
  drawingsOf,
  exportedRecordOf,
  inputIdsOf,
  inputRowOf,
  soleDrawingId,
  type PaneSpot,
} from './helpers/onePointTool';

/**
 * The Table tool: the Inputs rows it declares and the values it starts in, the table a single press
 * places without an editor, the cell its editor opens on and steps to, the edge and corner drags that
 * resize it and the grid its More menu commands leave. Pure Node, no browser: every case reads the
 * plugin's rows or drives a table on a preview host whose pane is 600 by 400 pane CSS px, its bars 20 px
 * apart.
 */

/** The setting a table keeps its grid in: the one Inputs row its dialog hides. */
const TABLE_GRID_INPUT_ID = 'grid';

/** The Inputs rows a Table declares, in the order its dialog lists them. */
const TABLE_INPUT_IDS: readonly string[] = [
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_H_ALIGN_INPUT_ID,
  TABLE_GRID_INPUT_ID,
];

/** The values a new table starts its text in: 14 pane CSS px, left aligned. */
const TABLE_FONT_SIZE_PX = 14;
const TABLE_H_ALIGN_DEFAULT = 'left';

/** The pane spot a placement puts the top left corner a table anchors on. */
const TABLE_ORIGIN_SPOT: PaneSpot = [100, 60];

/** The width of a column and the height of a row a case places its table with, in pane CSS px. */
const PLACED_COLUMN_WIDTH_PX = 120;
const PLACED_ROW_HEIGHT_PX = 80;

/** The grid a case places its table with: three columns and three rows of known sizes, every cell empty. */
const PLACED_GRID: TableGrid = {
  columns: [PLACED_COLUMN_WIDTH_PX, PLACED_COLUMN_WIDTH_PX, PLACED_COLUMN_WIDTH_PX],
  rows: [PLACED_ROW_HEIGHT_PX, PLACED_ROW_HEIGHT_PX, PLACED_ROW_HEIGHT_PX],
  cells: [
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
  ],
};

/** The width of a column too narrow for its cell's hint to stay on one line, in pane CSS px. */
const NARROW_COLUMN_WIDTH_PX = 40;

/** A table whose first cell alone is empty and narrow, every other cell holding text. */
const NARROW_EMPTY_GRID: TableGrid = {
  columns: [NARROW_COLUMN_WIDTH_PX, PLACED_COLUMN_WIDTH_PX],
  rows: [PLACED_ROW_HEIGHT_PX, PLACED_ROW_HEIGHT_PX],
  cells: [
    ['', 'filled'],
    ['filled', 'filled'],
  ],
};

/** The index of the first inner edge a table offers: the one after its first column or its first row. */
const FIRST_INNER_EDGE = 0;

/** How far a case drags a resizable cell edge, in pane CSS px. */
const EDGE_DRAG_TRAVEL_PX = 20;

/** The cells a case clicks: one inside the table, one later in reading order, the first and the last. */
const NAMED_CELL: TableCell = { row: 1, column: 2 };
const LATER_CELL: TableCell = { row: 2, column: 0 };
const FIRST_CELL: TableCell = { row: 0, column: 0 };
const LAST_CELL: TableCell = {
  row: PLACED_GRID.rows.length - 1,
  column: PLACED_GRID.columns.length - 1,
};

/** The labels of the More menu commands a table offers. */
const ADD_COLUMN_LABEL = 'Add column to right';
const ADD_ROW_LABEL = 'Add row below';
const REMOVE_COLUMN_LABEL = 'Remove column';
const REMOVE_ROW_LABEL = 'Remove row';

/** The grid a menu command works on, every size and text unlike so an edit tells where it landed. */
const MENU_GRID: TableGrid = {
  columns: [100, 110, 120],
  rows: [0, 40],
  cells: [
    ['a', 'b', 'c'],
    ['d', 'e', 'f'],
  ],
};

/** The cell a menu command is asked to act on in the menu grid. */
const MENU_CELL: TableCell = { row: 0, column: 1 };

/** A text key that names no cell of a table's grid. */
const OUTSIDE_CELL_KEY = 'cell:9:9';

/** A table placed and selected on a host that records the editor requests it makes. */
interface RecordedTable {
  readonly tool: NoteTool;
  readonly requests: ChartDrawingTextEditRequest[];
}

/** A box a canvas stand-in recorded, in pane CSS px. */
interface RecordedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A canvas stand-in and the boxes it was asked to clip to. */
interface ClippingCanvas {
  readonly context: CanvasRenderingContext2D;
  readonly boxes: readonly RecordedBox[];
  readonly clipCount: number;
}

/** The total of a table's column widths or row heights, in pane CSS px. */
function totalOf(sizes: readonly number[]): number {
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** One size listed for every column or every row a grid holds. */
function repeatedSize(count: number, size: number): readonly number[] {
  return Array.from({ length: count }, () => size);
}

/** Checks the sizes a grid holds against the sizes a case expects, in pane CSS px. */
function expectSizesNear(actualSizes: readonly number[], expectedSizes: readonly number[]): void {
  expect(actualSizes).toHaveLength(expectedSizes.length);
  for (const [index, size] of expectedSizes.entries()) {
    expect(actualSizes[index]).toBeCloseTo(size);
  }
}

/** The grid the settings of a table hold, as the app reads it. */
function gridOfSettings(settings: SettingValues): TableGrid {
  return readTableGrid(settings[TABLE_GRID_INPUT_ID]);
}

/** The settings a table holds with the given grid and every other input at its start value. */
function settingsWithTableGrid(grid: TableGrid): SettingValues {
  return resolveSettingValues(tablePlugin, { [TABLE_GRID_INPUT_ID]: storedTableGrid(grid) });
}

/** The grid a placed table holds in its settings. */
function gridOfTool(tool: NoteTool): TableGrid {
  const record = exportedRecordOf(tool) as unknown as {
    readonly settings: Readonly<Record<string, unknown>>;
  };
  return readTableGrid(record.settings[TABLE_GRID_INPUT_ID]);
}

/** The preview host a case reads the editor requests a table made of. */
function hostRecordingEdits(requests: ChartDrawingTextEditRequest[]): PreviewHost {
  const host = createPreviewToolHost();
  return { ...host, requestTextEdit: (request) => requests.push(request) };
}

/** A table placed at the origin with `grid`, selected so a press edits it. */
function placeSelectedTable(tool: NoteTool, grid: TableGrid): void {
  clickPane(tool, TABLE_ORIGIN_SPOT);
  const drawingId = soleDrawingId(tool);
  drawingsOf(tool).select(drawingId);
  drawingsOf(tool).setSettings(drawingId, settingsWithTableGrid(grid));
}

/** A table placed and selected on a fresh preview host with `grid`. */
function placedTableWith(grid: TableGrid): NoteTool {
  const tool = noteToolOn(tablePlugin, createPreviewToolHost());
  placeSelectedTable(tool, grid);
  return tool;
}

/** A table placed and selected on a fresh preview host, ready for a case to drag. */
function placedTable(): NoteTool {
  return placedTableWith(PLACED_GRID);
}

/** A table placed and selected, with the editor requests it makes gathered for a case to read. */
function placedRecordedTable(): RecordedTable {
  const requests: ChartDrawingTextEditRequest[] = [];
  const tool = noteToolOn(tablePlugin, hostRecordingEdits(requests));
  placeSelectedTable(tool, PLACED_GRID);
  return { tool, requests };
}

/** Builds a canvas stand-in that records the boxes it is asked to clip to and ignores other paints. */
function clippingCanvas(): ClippingCanvas {
  const boxes: RecordedBox[] = [];
  let clipCount = 0;
  const canvasState = new Map<string | symbol, unknown>();
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get: (_target, property) => {
      if (property === 'rect') {
        return (x: number, y: number, width: number, height: number): void => {
          boxes.push({ x, y, width, height });
        };
      }
      if (property === 'clip') {
        return (): void => {
          clipCount += 1;
        };
      }
      if (canvasState.has(property)) {
        return canvasState.get(property);
      }
      return (): void => {};
    },
    set: (_target, property, value) => {
      canvasState.set(property, value);
      return true;
    },
  });
  return {
    context,
    boxes,
    get clipCount() {
      return clipCount;
    },
  };
}

/** The pane spot at the middle of a cell of a placed table. */
function cellSpot(cell: TableCell): PaneSpot {
  return addSpots(TABLE_ORIGIN_SPOT, [
    cell.column * PLACED_COLUMN_WIDTH_PX + PLACED_COLUMN_WIDTH_PX / 2,
    cell.row * PLACED_ROW_HEIGHT_PX + PLACED_ROW_HEIGHT_PX / 2,
  ]);
}

/** The pane spot on the edge after a column, halfway down the first row. */
function columnEdgeSpot(afterColumn: number): PaneSpot {
  return [
    TABLE_ORIGIN_SPOT[0] + (afterColumn + 1) * PLACED_COLUMN_WIDTH_PX,
    TABLE_ORIGIN_SPOT[1] + PLACED_ROW_HEIGHT_PX / 2,
  ];
}

/** The pane spot on the edge after a row, halfway across the first column. */
function rowEdgeSpot(afterRow: number): PaneSpot {
  return [
    TABLE_ORIGIN_SPOT[0] + PLACED_COLUMN_WIDTH_PX / 2,
    TABLE_ORIGIN_SPOT[1] + (afterRow + 1) * PLACED_ROW_HEIGHT_PX,
  ];
}

/** The pane spot the bottom right corner of a table with `grid` at `origin` stands on. */
function bottomRightOf(origin: PaneSpot, grid: TableGrid): PaneSpot {
  return addSpots(origin, [totalOf(grid.columns), totalOf(grid.rows)]);
}

/** The pane spot the bottom right corner of a freshly placed table stands on. */
function bottomRightSpot(): PaneSpot {
  return bottomRightOf(TABLE_ORIGIN_SPOT, PLACED_GRID);
}

/** The text keys one editor step from a cell asks the app's editor for. */
function textKeysAfterStep(
  tool: NoteTool,
  requests: ChartDrawingTextEditRequest[],
  cell: TableCell,
  step: 1 | -1,
): (string | undefined)[] {
  requests.length = 0;
  tool.editNextText?.(soleDrawingId(tool), cellTextKey(cell), step);
  return requests.map((request) => request.textKey);
}

/** The settings a table keeps after the text of one cell is edited. */
function textSettingsAfter(textKey: string, text: string, settings: SettingValues): SettingValues {
  const textSettings = tablePlugin.textSettings;
  if (textSettings === undefined) {
    throw new Error('the Table tool takes no text settings');
  }
  return textSettings(textKey, text, settings);
}

/** The command the More menu offers under a label. */
function menuCommand(commandLabel: string): DrawingMenuCommand {
  const command = (tablePlugin.menuCommands ?? []).find((offered) => offered.label === commandLabel);
  if (command === undefined) {
    throw new Error(`the Table menu offers no ${commandLabel} command`);
  }
  return command;
}

/** The grid the settings hold after a menu command acts on a key, or on the last cell for null. */
function menuGridAfter(commandLabel: string, textKey: string | null): TableGrid {
  const command = menuCommand(commandLabel);
  if (command.settingsAfter === undefined) {
    throw new Error(`the ${commandLabel} command changes no settings`);
  }
  return gridOfSettings(command.settingsAfter(settingsWithTableGrid(MENU_GRID), textKey));
}

/** Whether the More menu offers a command in the settings a table holds. */
function menuCommandAvailable(commandLabel: string, settings: SettingValues): boolean {
  return menuCommand(commandLabel).isAvailable?.(settings) ?? true;
}

test('a Table declares its text rows and a hidden grid and starts in the default grid', () => {
  expect(inputIdsOf(tablePlugin)).toEqual(TABLE_INPUT_IDS);
  expect(inputRowOf(tablePlugin, TABLE_GRID_INPUT_ID)).toMatchObject({ hidden: true });
  const settings = resolveSettingValues(tablePlugin, {});
  expect(settings[TEXT_COLOR_INPUT_ID]).toBe(palette.text);
  expect(settings[TEXT_FONT_SIZE_INPUT_ID]).toBe(TABLE_FONT_SIZE_PX);
  expect(settings[TEXT_H_ALIGN_INPUT_ID]).toBe(TABLE_H_ALIGN_DEFAULT);
  expect(settings[TABLE_GRID_INPUT_ID]).toBe(storedTableGrid(defaultTableGrid()));
  expect(readTableGrid(settings[TABLE_GRID_INPUT_ID])).toEqual(defaultTableGrid());
});

test('a placement asks for no editor and leaves the tool holding its table', () => {
  withMeasuringDocument(() => {
    const requests: ChartDrawingTextEditRequest[] = [];
    const tool = noteToolOn(tablePlugin, hostRecordingEdits(requests));
    clickPane(tool, TABLE_ORIGIN_SPOT);
    expect(drawingsOf(tool).drawingIds()).toHaveLength(1);
    expectNotePointsAt(tool, [TABLE_ORIGIN_SPOT]);
    expect(gridOfTool(tool)).toEqual(defaultTableGrid());
    expect(requests).toEqual([]);
  });
});

test('a still click on a cell asks for that cell text', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = placedRecordedTable();
    stillPressNote(tool, cellSpot(NAMED_CELL));
    stillPressNote(tool, cellSpot(LATER_CELL));
    expect(requests.map((request) => request.textKey)).toEqual([cellTextKey(NAMED_CELL), cellTextKey(LATER_CELL)]);
  });
});

test('a press on a cell that travels moves the table instead of asking for its text', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = placedRecordedTable();
    const cell = cellSpot(NAMED_CELL);
    dragNote(tool, cell, addSpots(cell, DRAG_TRAVEL));
    expect(requests).toEqual([]);
    expectNotePointsAt(tool, [addSpots(TABLE_ORIGIN_SPOT, DRAG_TRAVEL)]);
  });
});

test('editNextText opens the next cell, goes round the end and steps back with -1', () => {
  withMeasuringDocument(() => {
    const { tool, requests } = placedRecordedTable();
    expect(textKeysAfterStep(tool, requests, NAMED_CELL, 1)).toEqual([cellTextKey(LATER_CELL)]);
    expect(textKeysAfterStep(tool, requests, LAST_CELL, 1)).toEqual([cellTextKey(FIRST_CELL)]);
    expect(textKeysAfterStep(tool, requests, FIRST_CELL, -1)).toEqual([cellTextKey(LAST_CELL)]);
  });
});

test('a drag on a column edge resizes that column alone and leaves the point', () => {
  withMeasuringDocument(() => {
    const tool = placedTable();
    const edge = columnEdgeSpot(FIRST_INNER_EDGE);
    dragNote(tool, edge, addSpots(edge, [EDGE_DRAG_TRAVEL_PX, 0]));
    const grid = gridOfTool(tool);
    expectSizesNear(grid.columns, [
      PLACED_COLUMN_WIDTH_PX + EDGE_DRAG_TRAVEL_PX,
      PLACED_COLUMN_WIDTH_PX,
      PLACED_COLUMN_WIDTH_PX,
    ]);
    expectSizesNear(grid.rows, PLACED_GRID.rows);
    expectNotePointsAt(tool, [TABLE_ORIGIN_SPOT]);
  });
});

test('a drag on a row edge resizes that row alone and leaves the point', () => {
  withMeasuringDocument(() => {
    const tool = placedTable();
    const edge = rowEdgeSpot(FIRST_INNER_EDGE);
    dragNote(tool, edge, addSpots(edge, [0, EDGE_DRAG_TRAVEL_PX]));
    const grid = gridOfTool(tool);
    expectSizesNear(grid.rows, [
      PLACED_ROW_HEIGHT_PX + EDGE_DRAG_TRAVEL_PX,
      PLACED_ROW_HEIGHT_PX,
      PLACED_ROW_HEIGHT_PX,
    ]);
    expectSizesNear(grid.columns, PLACED_GRID.columns);
    expectNotePointsAt(tool, [TABLE_ORIGIN_SPOT]);
  });
});

test('a drag on the bottom right corner scales columns and rows and keeps the point', () => {
  withMeasuringDocument(() => {
    const tool = placedTable();
    const corner = bottomRightSpot();
    dragNote(tool, corner, addSpots(corner, DRAG_TRAVEL));
    expectNotePointsAt(tool, [TABLE_ORIGIN_SPOT]);
    const grid = gridOfTool(tool);
    const columnWidth = (totalOf(PLACED_GRID.columns) + DRAG_TRAVEL[0]) / PLACED_GRID.columns.length;
    const rowHeight = (totalOf(PLACED_GRID.rows) + DRAG_TRAVEL[1]) / PLACED_GRID.rows.length;
    expectSizesNear(grid.columns, repeatedSize(PLACED_GRID.columns.length, columnWidth));
    expectSizesNear(grid.rows, repeatedSize(PLACED_GRID.rows.length, rowHeight));
  });
});

test('a drag on the top left corner moves the point and keeps the bottom right corner', () => {
  withMeasuringDocument(() => {
    const tool = placedTable();
    dragNote(tool, TABLE_ORIGIN_SPOT, addSpots(TABLE_ORIGIN_SPOT, DRAG_TRAVEL));
    const movedCorner = addSpots(TABLE_ORIGIN_SPOT, DRAG_TRAVEL);
    expectNotePointsAt(tool, [movedCorner]);
    const cornerBefore = bottomRightSpot();
    const cornerAfter = bottomRightOf(movedCorner, gridOfTool(tool));
    expect(cornerAfter[0]).toBeCloseTo(cornerBefore[0]);
    expect(cornerAfter[1]).toBeCloseTo(cornerBefore[1]);
  });
});

test('textSettings writes the text of one cell and leaves the rest of the grid as it is', () => {
  const settings = settingsWithTableGrid(PLACED_GRID);
  const written = textSettingsAfter(cellTextKey(NAMED_CELL), 'sales', settings);
  expect(gridOfSettings(written)).toEqual(withCellText(PLACED_GRID, NAMED_CELL, 'sales'));
  expect(textSettingsAfter(OUTSIDE_CELL_KEY, 'sales', settings)).toBe(settings);
});

test('each menu command edits the grid at the cell a key names and at the end for null', () => {
  const menuCellKey = cellTextKey(MENU_CELL);
  expect(menuGridAfter(ADD_COLUMN_LABEL, menuCellKey).cells[0]).toEqual(['a', 'b', '', 'c']);
  expect(menuGridAfter(ADD_COLUMN_LABEL, menuCellKey)).toEqual(withColumnAdded(MENU_GRID, MENU_CELL.column));
  expect(menuGridAfter(ADD_COLUMN_LABEL, null)).toEqual(withColumnAdded(MENU_GRID, null));
  expect(menuGridAfter(ADD_ROW_LABEL, menuCellKey)).toEqual(withRowAdded(MENU_GRID, MENU_CELL.row));
  expect(menuGridAfter(ADD_ROW_LABEL, null)).toEqual(withRowAdded(MENU_GRID, null));
  expect(menuGridAfter(REMOVE_COLUMN_LABEL, menuCellKey)).toEqual(withColumnRemoved(MENU_GRID, MENU_CELL.column));
  expect(menuGridAfter(REMOVE_COLUMN_LABEL, null)).toEqual(withColumnRemoved(MENU_GRID, null));
  expect(menuGridAfter(REMOVE_ROW_LABEL, menuCellKey)).toEqual(withRowRemoved(MENU_GRID, MENU_CELL.row));
  expect(menuGridAfter(REMOVE_ROW_LABEL, null)).toEqual(withRowRemoved(MENU_GRID, null));
});

test('the remove commands are unavailable at one column or one row', () => {
  const oneColumn = settingsWithTableGrid({
    columns: [PLACED_COLUMN_WIDTH_PX],
    rows: [PLACED_ROW_HEIGHT_PX, PLACED_ROW_HEIGHT_PX],
    cells: [['a'], ['b']],
  });
  expect(menuCommandAvailable(REMOVE_COLUMN_LABEL, oneColumn)).toBe(false);
  const oneRow = settingsWithTableGrid({
    columns: [PLACED_COLUMN_WIDTH_PX, PLACED_COLUMN_WIDTH_PX],
    rows: [PLACED_ROW_HEIGHT_PX],
    cells: [['a', 'b']],
  });
  expect(menuCommandAvailable(REMOVE_ROW_LABEL, oneRow)).toBe(false);
  const fullTable = settingsWithTableGrid(PLACED_GRID);
  expect(menuCommandAvailable(REMOVE_COLUMN_LABEL, fullTable)).toBe(true);
  expect(menuCommandAvailable(REMOVE_ROW_LABEL, fullTable)).toBe(true);
});

test('painting a selected table clips an empty narrow cell hint to its cell box', () => {
  withMeasuringDocument(() => {
    const tool = placedTableWith(NARROW_EMPTY_GRID);
    const canvas = clippingCanvas();
    const paintTarget = { context: canvas.context } as unknown as ChartDrawingPaintTarget;
    tool.drawDrawing?.(paintTarget, soleDrawingId(tool));
    expect(canvas.boxes).toEqual([
      {
        x: TABLE_ORIGIN_SPOT[0],
        y: TABLE_ORIGIN_SPOT[1],
        width: NARROW_COLUMN_WIDTH_PX,
        height: PLACED_ROW_HEIGHT_PX,
      },
    ]);
    expect(canvas.clipCount).toBe(1);
  });
});
