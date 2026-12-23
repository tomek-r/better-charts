/**
 * The pure grid model the table tool works on: the text of every cell, the width of every column and the
 * least height of every row, kept as one JSON string, since settings hold flat values only. A cell is
 * addressed by the row and the column it lies in, both counted from 0; a width and a height are pane CSS px,
 * and a row height of 0 lets the row fit its own text.
 */

/** The width, in pane CSS px, a column a table gains takes on. */
const DEFAULT_COLUMN_WIDTH = 120;

/** The least height a row a table gains stands at: 0 lets the row fit its own text. */
const DEFAULT_ROW_HEIGHT = 0;

/** How many columns and how many rows a new table starts with. */
const DEFAULT_COLUMN_COUNT = 3;
const DEFAULT_ROW_COUNT = 3;

/** The shape of the key a cell's text is kept under: the `cell:` prefix, then its row and its column. */
const CELL_TEXT_KEY_PATTERN = /^cell:(\d+):(\d+)$/;

/** A cell of a table: the row it lies in and the column it lies in, both counted from 0. */
export interface TableCell {
  readonly row: number;
  readonly column: number;
}

/**
 * A table's grid: the width of every column, the least height of every row, and the text of every cell by
 * row, then by column. The cells fit the sizes: one row of cells for every row, each as wide as the columns.
 */
export interface TableGrid {
  readonly columns: readonly number[];
  readonly rows: readonly number[];
  readonly cells: readonly (readonly string[])[];
}

/** The grid a new table starts as: three columns 120 px wide, three rows of height 0, every cell empty. */
export function defaultTableGrid(): TableGrid {
  return {
    columns: repeatedList(DEFAULT_COLUMN_COUNT, DEFAULT_COLUMN_WIDTH),
    rows: repeatedList(DEFAULT_ROW_COUNT, DEFAULT_ROW_HEIGHT),
    cells: Array.from({ length: DEFAULT_ROW_COUNT }, () => repeatedList(DEFAULT_COLUMN_COUNT, '')),
  };
}

/** A list of one value repeated as many times as asked. */
function repeatedList<T>(count: number, value: T): T[] {
  return Array.from({ length: count }, () => value);
}

/** The one JSON string the settings keep a grid in, since settings hold flat values only. */
export function storedTableGrid(grid: TableGrid): string {
  return JSON.stringify({ columns: grid.columns, rows: grid.rows, cells: grid.cells });
}

/**
 * The grid a stored settings value holds, or the default grid when that value is no grid: text that is no
 * JSON, a column or row list that is missing or empty, a size that is not a finite number of at least 0, a
 * cell that is not a text, or cells that do not fit the sizes.
 */
export function readTableGrid(stored: unknown): TableGrid {
  if (typeof stored !== 'string') {
    return defaultTableGrid();
  }
  return gridOfStored(stored) ?? defaultTableGrid();
}

/** The grid a stored settings string parses as, or null when it parses as none. */
function gridOfStored(stored: string): TableGrid | null {
  const parsed = parsedStored(stored);
  return parsed === undefined ? null : gridOfParsed(parsed);
}

/** The value a stored settings string parses as, or undefined when it is no JSON, which no JSON is. */
function parsedStored(stored: string): unknown {
  try {
    return JSON.parse(stored) as unknown;
  } catch {
    return undefined;
  }
}

/** The fields a stored grid is read from, each one still unchecked. */
interface StoredGridFields {
  readonly columns?: unknown;
  readonly rows?: unknown;
  readonly cells?: unknown;
}

/** The grid a parsed settings value describes, or null when it describes none. */
function gridOfParsed(parsed: unknown): TableGrid | null {
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const fields = parsed as StoredGridFields;
  const columns = sizesOf(fields.columns);
  const rows = sizesOf(fields.rows);
  if (columns === null || rows === null) {
    return null;
  }
  const cells = cellsOf(fields.cells, rows.length, columns.length);
  return cells === null ? null : { columns, rows, cells };
}

/** The sizes a stored column or row list holds: finite numbers of at least 0, at least one of them. */
function sizesOf(storedSizes: unknown): readonly number[] | null {
  const sizes = checkedListOf(storedSizes, isGridSize);
  return sizes === null || sizes.length === 0 ? null : sizes;
}

/** The cells a stored cell list holds, or null when they do not fit the rows and columns they must match. */
function cellsOf(storedCells: unknown, rowCount: number, columnCount: number): readonly (readonly string[])[] | null {
  if (!Array.isArray(storedCells) || storedCells.length !== rowCount) {
    return null;
  }
  const rows: (readonly string[])[] = [];
  for (const storedRow of storedCells as readonly unknown[]) {
    const row = cellsRowOf(storedRow, columnCount);
    if (row === null) {
      return null;
    }
    rows.push(row);
  }
  return rows;
}

/** One stored row of cells, or null when it is no list of texts as wide as the columns. */
function cellsRowOf(storedRow: unknown, columnCount: number): readonly string[] | null {
  const row = checkedListOf(storedRow, isCellText);
  return row === null || row.length !== columnCount ? null : row;
}

/** The values of a stored list, each one checked, or null when it is no list or holds a value that is not one. */
function checkedListOf<T>(storedList: unknown, check: (value: unknown) => value is T): T[] | null {
  if (!Array.isArray(storedList)) {
    return null;
  }
  const values: T[] = [];
  for (const value of storedList as readonly unknown[]) {
    if (!check(value)) {
      return null;
    }
    values.push(value);
  }
  return values;
}

/** Whether a stored size is one: a finite number of at least 0. */
function isGridSize(size: unknown): size is number {
  return typeof size === 'number' && Number.isFinite(size) && size >= 0;
}

/** Whether a stored cell is one: a text. */
function isCellText(text: unknown): text is string {
  return typeof text === 'string';
}

/** The grid with the text of one cell replaced, every other cell and both sizes kept as they are. */
export function withCellText(grid: TableGrid, cell: TableCell, text: string): TableGrid {
  const cells = grid.cells.map((row, rowIndex) =>
    rowIndex === cell.row ? rowWithCellText(row, cell.column, text) : row,
  );
  return { ...grid, cells };
}

/** One row of cells with the text of its given column replaced. */
function rowWithCellText(row: readonly string[], column: number, text: string): readonly string[] {
  return row.map((cellText, columnIndex) => (columnIndex === column ? text : cellText));
}

/** The grid with a column of the default width added after the given column, or at the end for null. */
export function withColumnAdded(grid: TableGrid, afterColumn: number | null): TableGrid {
  const index = afterColumn === null ? grid.columns.length : afterColumn + 1;
  return {
    columns: withInserted(grid.columns, index, DEFAULT_COLUMN_WIDTH),
    rows: grid.rows,
    cells: grid.cells.map((row) => withInserted(row, index, '')),
  };
}

/** The grid with a row of the default height added after the given row, or at the end for null. */
export function withRowAdded(grid: TableGrid, afterRow: number | null): TableGrid {
  const index = afterRow === null ? grid.rows.length : afterRow + 1;
  return {
    columns: grid.columns,
    rows: withInserted(grid.rows, index, DEFAULT_ROW_HEIGHT),
    cells: withInserted(grid.cells, index, repeatedList(grid.columns.length, '')),
  };
}

/** A list with one value inserted at the index, before the value that stood there. */
function withInserted<T>(values: readonly T[], index: number, value: T): readonly T[] {
  return [...values.slice(0, index), value, ...values.slice(index)];
}

/** The grid with the given column removed, or the last one for null, kept as it is when one alone is left. */
export function withColumnRemoved(grid: TableGrid, column: number | null): TableGrid {
  if (grid.columns.length <= 1) {
    return grid;
  }
  const index = column ?? grid.columns.length - 1;
  return {
    columns: withoutIndex(grid.columns, index),
    rows: grid.rows,
    cells: grid.cells.map((row) => withoutIndex(row, index)),
  };
}

/** The grid with the given row removed, or the last one for null, kept as it is when one alone is left. */
export function withRowRemoved(grid: TableGrid, row: number | null): TableGrid {
  if (grid.rows.length <= 1) {
    return grid;
  }
  const index = row ?? grid.rows.length - 1;
  return {
    columns: grid.columns,
    rows: withoutIndex(grid.rows, index),
    cells: withoutIndex(grid.cells, index),
  };
}

/** A list without the value at the index. */
function withoutIndex<T>(values: readonly T[], index: number): readonly T[] {
  return [...values.slice(0, index), ...values.slice(index + 1)];
}

/**
 * The cell one step after or before a cell in reading order, row by row, going round at either end of the
 * grid.
 */
export function nextCell(grid: TableGrid, cell: TableCell, step: 1 | -1): TableCell {
  const columnCount = grid.columns.length;
  const index = wrappedIndex(cell.row * columnCount + cell.column + step, columnCount * grid.rows.length);
  return { row: Math.floor(index / columnCount), column: index % columnCount };
}

/** The index of a cell of a grid of that many cells, going round at either end. */
function wrappedIndex(index: number, cellCount: number): number {
  return ((index % cellCount) + cellCount) % cellCount;
}

/** The key a cell's text is kept under: its row and its column in one text. */
export function cellTextKey(cell: TableCell): string {
  return `cell:${cell.row}:${cell.column}`;
}

/** The cell a key names, or null when the key names no cell. */
export function cellOfTextKey(key: string): TableCell | null {
  const match = CELL_TEXT_KEY_PATTERN.exec(key);
  if (match === null) {
    return null;
  }
  const [, row, column] = match;
  return { row: Number(row), column: Number(column) };
}
