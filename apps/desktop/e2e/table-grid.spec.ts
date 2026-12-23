import assert from 'node:assert/strict';
import test from 'node:test';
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

test('a new table starts with three columns 120 px wide and three rows of height 0', () => {
  const grid = defaultTableGrid();
  assert.equal(grid.columns.length, STARTER_COLUMNS);
  assert.ok(grid.columns.every((width) => width === COLUMN_WIDTH));
  assert.equal(grid.rows.length, STARTER_ROWS);
  assert.ok(grid.rows.every((height) => height === ROW_MIN_HEIGHT));
});

test('every cell of a new table is empty', () => {
  const grid = defaultTableGrid();
  assert.equal(grid.cells.length, STARTER_ROWS);
  for (const row of grid.cells) {
    assert.equal(row.length, STARTER_COLUMNS);
    assert.ok(row.every((text) => text === ''));
  }
});

test('a stored grid is one JSON string of its columns, its rows and its cells', () => {
  const stored = storedTableGrid(twoByTwoGrid());
  assert.equal(typeof stored, 'string');
  assert.deepEqual(JSON.parse(stored), {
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
  assert.deepEqual(readTableGrid(storedTableGrid(grid)), grid);
});

test('text that is no JSON reads as the default grid', () => {
  assert.deepEqual(readTableGrid('{"columns": [120'), defaultTableGrid());
});

test('text that is JSON of no grid reads as the default grid', () => {
  assert.deepEqual(readTableGrid('42'), defaultTableGrid());
});

test('a stored value that is no text reads as the default grid', () => {
  assert.deepEqual(readTableGrid({ columns: [120], rows: [0], cells: [['']] }), defaultTableGrid());
});

test('a stored grid with no column list reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf(undefined, [0], [['']])), defaultTableGrid());
});

test('a stored grid with no row list reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], undefined, [[]])), defaultTableGrid());
});

test('a stored grid with an empty column list reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([], [0], [])), defaultTableGrid());
});

test('a stored grid with an empty row list reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [], [])), defaultTableGrid());
});

test('a stored size that is no number reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf(['120'], [0], [['']])), defaultTableGrid());
});

test('a stored size of null reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [null], [['']])), defaultTableGrid());
});

test('a stored size below 0 reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [-1], [['']])), defaultTableGrid());
});

test('a stored cell that is no text reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [0], [[7]])), defaultTableGrid());
});

test('a stored grid with fewer rows of cells than rows reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [0, 0], [['']])), defaultTableGrid());
});

test('a stored grid with more rows of cells than rows reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [0], [[''], ['']])), defaultTableGrid());
});

test('a stored row of cells narrower than the columns reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120, 120], [0], [['']])), defaultTableGrid());
});

test('a stored row of cells wider than the columns reads as the default grid', () => {
  assert.deepEqual(readTableGrid(storedTextOf([120], [0], [['', '']])), defaultTableGrid());
});

test('replacing a cell text changes that cell alone', () => {
  const grid = twoByTwoGrid();
  const changed = withCellText(grid, { row: 1, column: 0 }, 'x');
  assert.deepEqual(changed.cells, [
    ['a', 'b'],
    ['x', 'd'],
  ]);
  assert.deepEqual(changed.columns, grid.columns);
  assert.deepEqual(changed.rows, grid.rows);
  assert.deepEqual(grid.cells, [
    ['a', 'b'],
    ['c', 'd'],
  ]);
});

test('a column added after a column takes its place and is 120 px wide with empty cells', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withColumnAdded(grid, 0);
  assert.deepEqual(added.columns, [100, COLUMN_WIDTH, 200]);
  assert.deepEqual(added.rows, [30]);
  assert.deepEqual(added.cells, [['a', '', 'b']]);
});

test('a column added after no column goes at the end', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withColumnAdded(grid, null);
  assert.deepEqual(added.columns, [100, 200, COLUMN_WIDTH]);
  assert.deepEqual(added.rows, [30]);
  assert.deepEqual(added.cells, [['a', 'b', '']]);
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
  assert.deepEqual(added.rows, [30, ROW_MIN_HEIGHT, 40]);
  assert.deepEqual(added.columns, [100, 200]);
  assert.deepEqual(added.cells, [
    ['a', 'b'],
    ['', ''],
    ['c', 'd'],
  ]);
});

test('a row added after no row goes at the end', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const added = withRowAdded(grid, null);
  assert.deepEqual(added.rows, [30, ROW_MIN_HEIGHT]);
  assert.deepEqual(added.columns, [100, 200]);
  assert.deepEqual(added.cells, [
    ['a', 'b'],
    ['', ''],
  ]);
});

test('a removed column takes its width and its cells out of the grid', () => {
  const grid = gridOf([100, 200, 300], [30], [['a', 'b', 'c']]);
  const removed = withColumnRemoved(grid, 1);
  assert.deepEqual(removed.columns, [100, 300]);
  assert.deepEqual(removed.rows, [30]);
  assert.deepEqual(removed.cells, [['a', 'c']]);
});

test('a column removed from no column is the last column', () => {
  const grid = gridOf([100, 200], [30], [['a', 'b']]);
  const removed = withColumnRemoved(grid, null);
  assert.deepEqual(removed.columns, [100]);
  assert.deepEqual(removed.cells, [['a']]);
});

test('a grid with one column left is kept as it is when a column is removed', () => {
  const grid = gridOf([100], [30], [['a']]);
  assert.deepEqual(withColumnRemoved(grid, 0), grid);
  assert.deepEqual(withColumnRemoved(grid, null), grid);
});

test('a removed row takes its height and its cells out of the grid', () => {
  const grid = gridOf([100], [30, 40, 50], [['a'], ['b'], ['c']]);
  const removed = withRowRemoved(grid, 1);
  assert.deepEqual(removed.rows, [30, 50]);
  assert.deepEqual(removed.columns, [100]);
  assert.deepEqual(removed.cells, [['a'], ['c']]);
});

test('a row removed from no row is the last row', () => {
  const grid = gridOf([100], [30, 40], [['a'], ['b']]);
  const removed = withRowRemoved(grid, null);
  assert.deepEqual(removed.rows, [30]);
  assert.deepEqual(removed.cells, [['a']]);
});

test('a grid with one row left is kept as it is when a row is removed', () => {
  const grid = gridOf([100], [30], [['a']]);
  assert.deepEqual(withRowRemoved(grid, 0), grid);
  assert.deepEqual(withRowRemoved(grid, null), grid);
});

test('a cell stepped forward moves along its row and into the next one', () => {
  assert.deepEqual(nextCell(twoByTwoGrid(), { row: 0, column: 1 }, 1), { row: 1, column: 0 });
});

test('a cell stepped forward at the end of the grid goes round to its start', () => {
  assert.deepEqual(nextCell(twoByTwoGrid(), { row: 1, column: 1 }, 1), { row: 0, column: 0 });
});

test('a cell stepped backward moves along its row and into the one before', () => {
  assert.deepEqual(nextCell(twoByTwoGrid(), { row: 1, column: 0 }, -1), { row: 0, column: 1 });
});

test('a cell stepped backward at the start of the grid goes round to its end', () => {
  assert.deepEqual(nextCell(twoByTwoGrid(), { row: 0, column: 0 }, -1), { row: 1, column: 1 });
});

test('a cell key names its row and its column', () => {
  assert.equal(cellTextKey({ row: 2, column: 1 }), 'cell:2:1');
});

test('a cell key reads back as the cell it names', () => {
  const cell = { row: 2, column: 1 };
  assert.deepEqual(cellOfTextKey(cellTextKey(cell)), cell);
});

test('a key that names no cell reads as none', () => {
  assert.equal(cellOfTextKey('other:1:2'), null);
  assert.equal(cellOfTextKey('cell:1'), null);
  assert.equal(cellOfTextKey('cell:-1:2'), null);
  assert.equal(cellOfTextKey('cell:a:b'), null);
  assert.equal(cellOfTextKey('cell:1:2:3'), null);
});
