import { expect, test } from '@playwright/test';
import {
  cellOfTextKey,
  cellTextKey,
  defaultTableGrid,
  nextCell,
  readTableGrid,
  storedTableGrid,
  withCellText,
  withColumnAdded,
  withColumnRemoved,
  withRowAdded,
  withRowRemoved,
} from '../src/features/tools/notes/tableGrid';
import type { TableGrid } from '../src/features/tools/notes/tableGrid';

/** The width a column a table gains takes on, and the least height a row it gains stands at. */
const COLUMN_WIDTH = 120;
const ROW_MIN_HEIGHT = 0;

/** How many columns and how many rows a new table starts with. */
const STARTER_COLUMNS = 3;
const STARTER_ROWS = 3;

/** A grid as a test writes it out: its column widths, its row heights and its cells by row, then column. */
function gridOf(columns: readonly number[], rows: readonly number[], cells: readonly (readonly string[])[]): TableGrid {
  return { columns, rows, cells };
}

/** The stored settings text of the given fields, written out the way settings keep them. */
function storedTextOf(columns: unknown, rows: unknown, cells: unknown): string {
  return JSON.stringify({ columns, rows, cells });
}

/** A two column, two row grid whose texts tell its cells apart. */
function twoByTwoGrid(): TableGrid {
  return gridOf(
    [100, 200],
    [30, 40],
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  );
}

/** Checks the grid a change gave, part by part, against the grid that change should have given. */
function expectGrid(actual: TableGrid, expected: TableGrid): void {
  expect(actual.rows).toStrictEqual(expected.rows);
  expect(actual.columns).toStrictEqual(expected.columns);
  expect(actual.cells).toStrictEqual(expected.cells);
}

test('a new table starts with three columns 120 px wide and three rows of height 0', () => {
  const grid = defaultTableGrid();
  expect(grid.columns.length).toBe(STARTER_COLUMNS);
  expect(grid.columns.every((width) => width === COLUMN_WIDTH)).toBe(true);
  expect(grid.rows.length).toBe(STARTER_ROWS);
  expect(grid.rows.every((height) => height === ROW_MIN_HEIGHT)).toBe(true);
});

test('every cell of a new table is empty', () => {
  const grid = defaultTableGrid();
  expect(grid.cells.length).toBe(STARTER_ROWS);
  for (const row of grid.cells) {
    expect(row.length).toBe(STARTER_COLUMNS);
    expect(row.every((text) => text === '')).toBe(true);
  }
});

test('a stored grid is one JSON string of its columns, its rows and its cells', () => {
  const stored = storedTableGrid(twoByTwoGrid());
  expect(typeof stored).toBe('string');
  expect(JSON.parse(stored)).toStrictEqual({
    columns: [100, 200],
    rows: [30, 40],
    cells: [
      ['a', 'b'],
      ['c', 'd'],
    ],
  });
});

test('a stored grid reads back as the grid it was written from', () => {
  const grid = gridOf(
    [100.5, 200],
    [0, 25],
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  );
  expect(readTableGrid(storedTableGrid(grid))).toStrictEqual(grid);
});

test('text that is no JSON reads as the default grid', () => {
  expect(readTableGrid('{"columns": [120')).toStrictEqual(defaultTableGrid());
});

test('text that is JSON of no grid reads as the default grid', () => {
  expect(readTableGrid('42')).toStrictEqual(defaultTableGrid());
});

test('a stored value that is no text reads as the default grid', () => {
  expect(readTableGrid({ columns: [120], rows: [0], cells: [['']] })).toStrictEqual(defaultTableGrid());
});

test('a stored grid with no column list reads as the default grid', () => {
  expect(readTableGrid(storedTextOf(undefined, [0], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored grid with no row list reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], undefined, [[]]))).toStrictEqual(defaultTableGrid());
});

test('a stored grid with an empty column list reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([], [0], []))).toStrictEqual(defaultTableGrid());
});

test('a stored grid with an empty row list reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [], []))).toStrictEqual(defaultTableGrid());
});

test('a stored size that is no number reads as the default grid', () => {
  expect(readTableGrid(storedTextOf(['120'], [0], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored size of null reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [null], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored size below 0 reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [-1], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored cell that is no text reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [0], [[7]]))).toStrictEqual(defaultTableGrid());
});

test('a stored grid with fewer rows of cells than rows reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [0, 0], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored grid with more rows of cells than rows reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [0], [[''], ['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored row of cells narrower than the columns reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120, 120], [0], [['']]))).toStrictEqual(defaultTableGrid());
});

test('a stored row of cells wider than the columns reads as the default grid', () => {
  expect(readTableGrid(storedTextOf([120], [0], [['', '']]))).toStrictEqual(defaultTableGrid());
});

test('replacing a cell text changes that cell alone', () => {
  const grid = twoByTwoGrid();
  const changed = withCellText(grid, { row: 1, column: 0 }, 'x');
  expect(changed.cells).toStrictEqual([
    ['a', 'b'],
    ['x', 'd'],
  ]);
  expect(changed.columns).toStrictEqual(grid.columns);
  expect(changed.rows).toStrictEqual(grid.rows);
  expect(grid.cells).toStrictEqual([
    ['a', 'b'],
    ['c', 'd'],
  ]);
});

test('a column added after a column takes its place and is 120 px wide with empty cells', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withColumnAdded(grid, 0);
  expect(added.columns).toStrictEqual([100, COLUMN_WIDTH, 200]);
  expect(added.rows).toStrictEqual([30]);
  expect(added.cells).toStrictEqual([['a', '', 'b']]);
});

test('a column added after no column goes at the end', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withColumnAdded(grid, null);
  expect(added.columns).toStrictEqual([100, 200, COLUMN_WIDTH]);
  expect(added.rows).toStrictEqual([30]);
  expect(added.cells).toStrictEqual([['a', 'b', '']]);
});

test('a row added after a row takes its place and stands at height 0 with empty cells', () => {
  const grid = gridOf(
    [100, 200],
    [30, 40],
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  );
  const added = withRowAdded(grid, 0);
  expectGrid(
    added,
    gridOf(
      [100, 200],
      [30, ROW_MIN_HEIGHT, 40],
      [
        ['a', 'b'],
        ['', ''],
        ['c', 'd'],
      ],
    ),
  );
});

test('a row added after no row goes at the end', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withRowAdded(grid, null);
  expectGrid(
    added,
    gridOf(
      [100, 200],
      [30, ROW_MIN_HEIGHT],
      [
        ['a', 'b'],
        ['', ''],
      ],
    ),
  );
});

test('a removed column takes its width and its cells out of the grid', () => {
  const grid = gridOf([100, 200, 300], [30], [['a', 'b', 'c']]);
  const removed = withColumnRemoved(grid, 1);
  expect(removed.columns).toStrictEqual([100, 300]);
  expect(removed.rows).toStrictEqual([30]);
  expect(removed.cells).toStrictEqual([['a', 'c']]);
});

test('a column removed from no column is the last column', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const removed = withColumnRemoved(grid, null);
  expect(removed.columns).toStrictEqual([100]);
  expect(removed.cells).toStrictEqual([['a']]);
});

test('a grid with one column left is kept as it is when a column is removed', () => {
  const grid = gridOf([100], [30], [['a']]);
  expect(withColumnRemoved(grid, 0)).toStrictEqual(grid);
  expect(withColumnRemoved(grid, null)).toStrictEqual(grid);
});

test('a removed row takes its height and its cells out of the grid', () => {
  const grid = gridOf([100], [30, 40, 50], [['a'], ['b'], ['c']]);
  const removed = withRowRemoved(grid, 1);
  expect(removed.rows).toStrictEqual([30, 50]);
  expect(removed.columns).toStrictEqual([100]);
  expect(removed.cells).toStrictEqual([['a'], ['c']]);
});

test('a row removed from no row is the last row', () => {
  const grid = gridOf([100], [30, 40], [['a'], ['b']]);
  const removed = withRowRemoved(grid, null);
  expect(removed.rows).toStrictEqual([30]);
  expect(removed.cells).toStrictEqual([['a']]);
});

test('a grid with one row left is kept as it is when a row is removed', () => {
  const grid = gridOf([100], [30], [['a']]);
  expect(withRowRemoved(grid, 0)).toStrictEqual(grid);
  expect(withRowRemoved(grid, null)).toStrictEqual(grid);
});

test('a cell stepped forward moves along its row and into the next one', () => {
  expect(nextCell(twoByTwoGrid(), { row: 0, column: 1 }, 1)).toStrictEqual({ row: 1, column: 0 });
});

test('a cell stepped forward at the end of the grid goes round to its start', () => {
  expect(nextCell(twoByTwoGrid(), { row: 1, column: 1 }, 1)).toStrictEqual({ row: 0, column: 0 });
});

test('a cell stepped backward moves along its row and into the one before', () => {
  expect(nextCell(twoByTwoGrid(), { row: 1, column: 0 }, -1)).toStrictEqual({ row: 0, column: 1 });
});

test('a cell stepped backward at the start of the grid goes round to its end', () => {
  expect(nextCell(twoByTwoGrid(), { row: 0, column: 0 }, -1)).toStrictEqual({ row: 1, column: 1 });
});

test('a cell key names its row and its column', () => {
  expect(cellTextKey({ row: 2, column: 1 })).toBe('cell:2:1');
});

test('a cell key reads back as the cell it names', () => {
  const cell = { row: 2, column: 1 };
  expect(cellOfTextKey(cellTextKey(cell))).toStrictEqual(cell);
});

test('a key that names no cell reads as none', () => {
  expect(cellOfTextKey('other:1:2')).toBe(null);
  expect(cellOfTextKey('cell:1')).toBe(null);
  expect(cellOfTextKey('cell:-1:2')).toBe(null);
  expect(cellOfTextKey('cell:a:b')).toBe(null);
  expect(cellOfTextKey('cell:1:2:3')).toBe(null);
});
