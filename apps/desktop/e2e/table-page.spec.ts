import { expect, test, type Page } from '@playwright/test';
import {
  pickDrawingTool,
  pressElsewhere,
  savedDrawingSetting,
  textEditor,
  undoButton,
} from './helpers/chartDrawingPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The Table tool on the chart: placing it opens no editor while a click on a cell opens its editor,
 * Tab saves the cell and opens the next one, Shift+Tab goes back to the cell before and its text,
 * Escape leaves the cell as it was, Add column to right puts an empty column right of the active
 * cell's column and undo takes it back, and a table selected again as a whole adds its column at
 * the end.
 */

/** The viewport the table's corner and cell points are given at, in CSS px. */
const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 720;

/** The Table row of the Text and notes menu. */
const TABLE_TOOL_LABEL = 'Table';

/** The page point the Table tool's press puts the table's corner at, in viewport CSS px. */
const TABLE_CORNER = { x: 343, y: 470 };

/** The page point of the top row's first cell and the width every cell is drawn at, in viewport CSS px. */
const FIRST_CELL = { x: 380, y: 485 };
const CELL_WIDTH_PX = 120;

/** The row and columns the cases press and read, counted from the table's corner. */
const TOP_ROW = 0;
const FIRST_COLUMN = 0;
const SECOND_COLUMN = 1;

/** The texts the cases type into the first two cells of the top row. */
const FIRST_CELL_TEXT = 'Alpha';
const SECOND_CELL_TEXT = 'Beta';

/** The setting a table stores its grid under. */
const GRID_SETTING_KEY = 'grid';

/** The menu action that adds a column right of the active cell's column, or of the table's last column. */
const ADD_COLUMN_RIGHT = 'Add column to right';

test.use({ viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT } });

/** The saved table grid: a width per column, a height per row and the text of every cell, row by row. */
interface SavedGrid {
  columns: number[];
  rows: number[];
  cells: string[][];
}

/** Presses one page point, in viewport CSS px. */
async function pressPoint(page: Page, point: { x: number; y: number }): Promise<void> {
  await page.mouse.click(point.x, point.y);
}

/** The point of the cell in one column of the table's top row. */
function topRowCell(column: number): { x: number; y: number } {
  return { x: FIRST_CELL.x + column * CELL_WIDTH_PX, y: FIRST_CELL.y };
}

/** Picks the Table tool and presses its corner, which places the table. */
async function placeTable(page: Page): Promise<void> {
  await pickDrawingTool(page, TABLE_TOOL_LABEL);
  await pressPoint(page, TABLE_CORNER);
}

/** Presses the top row's cell in one column and waits for the editor the press opens. */
async function openCellEditor(page: Page, column: number): Promise<void> {
  await pressPoint(page, topRowCell(column));
  await expect(textEditor(page)).toBeVisible();
}

/**
 * Opens the Table page, places a table, types the first cell's text and presses Tab, which saves
 * it and opens the next cell's editor.
 */
async function placeTableWithFirstCellFilled(page: Page): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await placeTable(page);
  await openCellEditor(page, FIRST_COLUMN);
  await page.keyboard.type(FIRST_CELL_TEXT);
  await page.keyboard.press('Tab');
}

/** The grid the saved table holds, undefined while the backend holds no table. */
async function savedGrid(page: Page): Promise<SavedGrid | undefined> {
  const setting = await savedDrawingSetting(page, GRID_SETTING_KEY);
  if (typeof setting !== 'string') {
    return undefined;
  }
  return JSON.parse(setting) as SavedGrid;
}

/** The text the saved grid holds in one cell. */
async function savedCellText(page: Page, row: number, column: number): Promise<string | undefined> {
  return (await savedGrid(page))?.cells[row]?.[column];
}

/** How many columns the saved grid holds, undefined while the backend holds no table. */
async function savedColumns(page: Page): Promise<number | undefined> {
  return (await savedGrid(page))?.columns.length;
}

/** Whether the saved grid's column at one index holds no text, false while the backend holds no table. */
async function savedColumnEmpty(page: Page, column: number): Promise<boolean> {
  const grid = await savedGrid(page);
  return grid !== undefined && grid.cells.every((row) => (row[column] ?? '') === '');
}

/** Waits for the backend to hold the table's grid and answers it. */
async function waitSavedGrid(page: Page): Promise<SavedGrid> {
  await expect.poll(() => savedGrid(page)).toBeDefined();
  const grid = await savedGrid(page);
  if (grid === undefined) {
    throw new Error('The backend holds no table grid.');
  }
  return grid;
}

/** Picks an action of the selected table's menu, which the last toolbar button opens. */
async function pickTableAction(page: Page, actionName: string): Promise<void> {
  await page.getByRole('toolbar').last().getByRole('button').last().click();
  await page.getByRole('menuitem', { name: actionName, exact: true }).click();
}

/** Adds a column right of the active cell's column and waits for the saved grid to hold one more. */
async function addColumnToRight(page: Page, gridBeforeAdd: SavedGrid): Promise<void> {
  await pickTableAction(page, ADD_COLUMN_RIGHT);
  await expect.poll(() => savedColumns(page)).toBe(gridBeforeAdd.columns.length + 1);
}

test('placing a Table opens no editor, and a text in each of two cells saves both', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  const editor = textEditor(page);
  await placeTable(page);
  await expect(editor).toBeHidden();

  await openCellEditor(page, FIRST_COLUMN);
  await page.keyboard.type(FIRST_CELL_TEXT);
  await page.keyboard.press('Tab');
  await expect(editor).toBeVisible();
  await expect(editor).toHaveText('');
  await page.keyboard.type(SECOND_CELL_TEXT);
  await page.keyboard.press('Tab');
  await pressElsewhere(page);

  await expect.poll(() => savedCellText(page, TOP_ROW, FIRST_COLUMN)).toBe(FIRST_CELL_TEXT);
  await expect.poll(() => savedCellText(page, TOP_ROW, SECOND_COLUMN)).toBe(SECOND_CELL_TEXT);
});

test('Shift+Tab goes back to the cell before, whose text the editor holds', async ({ page }) => {
  await placeTableWithFirstCellFilled(page);
  await page.keyboard.press('Shift+Tab');

  await expect(textEditor(page)).toHaveText(FIRST_CELL_TEXT);
});

test('Escape leaves the cell as it was', async ({ page }) => {
  await placeTableWithFirstCellFilled(page);
  await page.keyboard.type(SECOND_CELL_TEXT);
  await page.keyboard.press('Escape');
  await pressElsewhere(page);

  await expect.poll(() => savedCellText(page, TOP_ROW, FIRST_COLUMN)).toBe(FIRST_CELL_TEXT);
  await expect.poll(() => savedCellText(page, TOP_ROW, SECOND_COLUMN)).toBe('');
});

test('Add column to right puts an empty column second, and undo takes it back', async ({ page }) => {
  await placeTableWithFirstCellFilled(page);
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => savedCellText(page, TOP_ROW, FIRST_COLUMN)).toBe(FIRST_CELL_TEXT);
  const beforeAdd = await waitSavedGrid(page);

  await addColumnToRight(page, beforeAdd);

  await expect.poll(() => savedCellText(page, TOP_ROW, FIRST_COLUMN)).toBe(FIRST_CELL_TEXT);
  await expect.poll(() => savedColumnEmpty(page, SECOND_COLUMN)).toBe(true);
  await undoButton(page).click();
  await expect.poll(() => savedGrid(page)).toEqual(beforeAdd);
});

test('the table selected again after a press elsewhere adds its column at the end', async ({ page }) => {
  await placeTableWithFirstCellFilled(page);
  await page.keyboard.type(SECOND_CELL_TEXT);
  await pressElsewhere(page);
  const beforeAdd = await waitSavedGrid(page);

  await pressPoint(page, topRowCell(FIRST_COLUMN));
  await addColumnToRight(page, beforeAdd);

  await expect.poll(() => savedCellText(page, TOP_ROW, SECOND_COLUMN)).toBe(SECOND_CELL_TEXT);
  await expect.poll(() => savedColumnEmpty(page, beforeAdd.columns.length)).toBe(true);
});
