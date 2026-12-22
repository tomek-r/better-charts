import { expect, test, type Locator, type Page } from '@playwright/test';
import { savedDrawings } from './helpers/drawingToolbarPage';
import { panePoint, placeDrawing, type AnchorClick } from './helpers/drawingToolsPage';
import { openObjectTree } from './helpers/indicatorObjectTree';
import { attachSma } from './helpers/indicatorsDialog';
import { openChart } from './helpers/openChart';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The lock's rail entry and what its locks stop: the head button that switches the lock its mode names, the
 * menu of the three locks behind the arrow tab beside it, and the indicator rows of the object tree, which
 * stop moving while indicators are locked.
 */

/** The lock's entry in the rail: its head, its arrow tab and, while open, its menu. */
function lockEntry(page: Page): Locator {
  return page.locator('[data-tool-group="lock"]');
}

/** The lock's head button, looked for inside its rail entry; its arrow tab has a name of its own. */
function lockHead(page: Page): Locator {
  return lockEntry(page).getByRole('button', { name: 'Lock', exact: true });
}

/** The rail's pointer group head: the lock is no tool, so it keeps naming the active tool. */
function pointerToolHead(page: Page): Locator {
  return page.getByRole('button', { name: 'Pointer tools', exact: true });
}

/** The rows the lock's menu offers, in the order it lists them, with the title each one gives the head. */
const LOCK_ROWS: readonly { readonly row: string; readonly unlockTitle: string }[] = [
  { row: 'Lock drawings', unlockTitle: 'Unlock drawings' },
  { row: 'Lock indicators', unlockTitle: 'Unlock indicators' },
  { row: 'Lock all', unlockTitle: 'Unlock all' },
];

/** Opens the lock's menu from the arrow tab, which the pointer reveals, and answers the menu. */
async function openLockMenu(page: Page): Promise<Locator> {
  const entry = lockEntry(page);
  await entry.locator('.tool-rail-btn').hover();
  await entry.locator('.tool-rail-arrow').click();
  const menu = page.getByRole('menu', { name: 'Lock' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Picks one of the lock's rows, which switches the lock it names and leaves the menu closed behind it. */
async function chooseLockRow(page: Page, row: string): Promise<void> {
  const menu = await openLockMenu(page);
  await menu.getByRole('menuitemradio', { name: row }).click();
  await expect(page.getByRole('menu', { name: 'Lock' })).toHaveCount(0);
}

/** A spot on the page, in pixels. */
interface PagePoint {
  readonly x: number;
  readonly y: number;
}

/** The trend line tool's row in the drawing flyout and the id its saved drawing carries. */
const TREND_LINE_TOOL = 'Trendline';
const TREND_LINE_TOOL_ID = 'trendline';

/** Where the line's two anchors are placed: a bar slot of the stub's ten, and how far down the host each sits. */
const LINE_START: AnchorClick = [3, 0.4];
const LINE_END: AnchorClick = [7, 0.6];
const LINE_ANCHORS: readonly AnchorClick[] = [LINE_START, LINE_END];

/**
 * Where the drag of the end point tries to take it while drawings are locked: one bar slot to the left at the
 * same height, so a lock that let the drag through would move the end's time.
 */
const LINE_END_LOCKED_DRAG: AnchorClick = [6, 0.6];

/**
 * Where the drag of the line's end point takes it once the lock is off: another bar slot and another height
 * than the end was placed at, so the drag would move it whichever side the lock failed to hold.
 */
const LINE_END_MOVED: AnchorClick = [6, 0.25];

/** The pointer steps one drag takes, so the chart sees a drag and not one jump. */
const DRAG_STEPS = 8;

/** Places a trend line with two anchor clicks, which leaves the line selected. */
async function placeTrendLine(page: Page): Promise<void> {
  await placeDrawing(page, TREND_LINE_TOOL, LINE_ANCHORS);
}

/** Boots the desk and waits for its chart to be drawn, so a click on a bar slot lands on a bar. */
async function openDeskOnChart(page: Page): Promise<void> {
  await gotoWithStub(page);
  await openChart(page);
}

/** Boots the desk, waits for its chart and places the trend line on it, leaving the line selected. */
async function openDeskWithTrendLine(page: Page): Promise<void> {
  await openDeskOnChart(page);
  await placeTrendLine(page);
}

/** Where one anchor click falls on the page. */
async function anchorPoint(page: Page, anchor: AnchorClick): Promise<PagePoint> {
  const [slot, down] = anchor;
  return panePoint(page, slot, down);
}

/** Presses at `from` and drags to `to`, as dragging a drawing's point does. */
async function dragBetween(page: Page, from: PagePoint, to: PagePoint): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/** The stored anchors of the trend line the case placed, as the backend saved them. */
async function savedLineAnchors(page: Page): Promise<unknown> {
  const saved = await savedDrawings(page);
  const line = saved.find((drawing) => drawing.toolId === TREND_LINE_TOOL_ID);
  if (line === undefined) {
    throw new Error('The trend line the case placed is not among the saved drawings.');
  }
  const { points } = line;
  if (points === undefined) {
    throw new Error('The saved trend line holds no anchors.');
  }
  return points;
}

/** The arrow key that has a row to step to from a row standing at `index`: up from any row but the topmost. */
function stepKey(index: number): string {
  return index === 0 ? 'ArrowDown' : 'ArrowUp';
}

/** The place a row stands at in its list: the index the list reorders it by. */
async function rowIndexOf(row: Locator): Promise<number> {
  return Number(await row.getAttribute('data-row-index'));
}

/** Focuses the name button of one object tree row, which is where the row reads its arrow keys. */
async function focusRowName(row: Locator): Promise<void> {
  await row.getByRole('button').first().focus();
}

test('the lock starts off on mode all, with an open padlock and its menu closed', async ({ page }) => {
  const { pageErrors } = await gotoWithStub(page);
  const head = lockHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('title', 'Lock all');
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect(head).not.toHaveClass(/active/);
  await expect(page.getByRole('menu', { name: 'Lock' })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('pressing the head locks the mode it names, and pressing it again unlocks it', async ({ page }) => {
  await gotoWithStub(page);
  const head = lockHead(page);
  const openPadlock = await head.locator('svg').innerHTML();
  await head.click();
  await expect(head).toHaveAttribute('title', 'Unlock all');
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await expect(head).toHaveClass(/active/);
  expect(await head.locator('svg').innerHTML()).not.toBe(openPadlock);
  await head.click();
  await expect(head).toHaveAttribute('title', 'Lock all');
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  expect(await head.locator('svg').innerHTML()).toBe(openPadlock);
});

test('each row locks what it names, closes the menu and stands checked while that lock is on', async ({ page }) => {
  await gotoWithStub(page);
  for (const { row, unlockTitle } of LOCK_ROWS) {
    await chooseLockRow(page, row);
    const head = lockHead(page);
    await expect(head).toHaveAttribute('title', unlockTitle);
    await expect(head).toHaveAttribute('aria-pressed', 'true');
    const menu = await openLockMenu(page);
    await expect(menu.getByRole('menuitemradio', { name: row })).toHaveAttribute('aria-checked', 'true');
    for (const other of LOCK_ROWS.filter((candidate) => candidate.row !== row)) {
      await expect(menu.getByRole('menuitemradio', { name: other.row })).toHaveAttribute('aria-checked', 'false');
    }
    await page.keyboard.press('Escape');
  }
});

test('Escape closes the lock menu and hands focus back to the head', async ({ page }) => {
  await gotoWithStub(page);
  await openLockMenu(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Lock' })).toHaveCount(0);
  await expect(lockHead(page)).toBeFocused();
});

test('the chosen row survives a page reload', async ({ page }) => {
  await gotoWithStub(page);
  await chooseLockRow(page, 'Lock indicators');
  await expect(lockHead(page)).toHaveAttribute('title', 'Unlock indicators');
  await page.reload();
  const head = lockHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('title', 'Unlock indicators');
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  const menu = await openLockMenu(page);
  await expect(menu.getByRole('menuitemradio', { name: 'Lock indicators' })).toHaveAttribute('aria-checked', 'true');
});

test('the lock is no tool: its head and its rows leave the active tool alone', async ({ page }) => {
  await gotoWithStub(page);
  const pointer = pointerToolHead(page);
  const pointerIcon = pointer.locator('.drawing-tool-icon');
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
  await lockHead(page).click();
  await expect(lockHead(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(pointer).toHaveClass(/active/);
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
  await chooseLockRow(page, 'Lock indicators');
  await expect(pointer).toHaveClass(/active/);
  await expect(pointerIcon).toHaveAttribute('data-icon', 'arrow');
});

test('with drawings locked, dragging a selected trend line leaves its points where they were', async ({ page }) => {
  await openDeskWithTrendLine(page);
  await chooseLockRow(page, 'Lock drawings');
  const lineEnd = await anchorPoint(page, LINE_END);
  const lockedTarget = await anchorPoint(page, LINE_END_LOCKED_DRAG);
  const lockedAnchors = await savedLineAnchors(page);
  await dragBetween(page, lineEnd, lockedTarget);
  expect(await savedLineAnchors(page)).toEqual(lockedAnchors);
  const head = lockHead(page);
  await head.click();
  await expect(head).toHaveAttribute('title', 'Lock drawings');
  // The locked drag scrolled the chart sideways, so the end's page point read before it is stale: read again.
  const scrolledEnd = await anchorPoint(page, LINE_END);
  const movedEnd = await anchorPoint(page, LINE_END_MOVED);
  await dragBetween(page, scrolledEnd, movedEnd);
  await expect.poll(() => savedLineAnchors(page)).not.toEqual(lockedAnchors);
});

test('drawing a new line switches the drawings lock off', async ({ page }) => {
  await openDeskOnChart(page);
  await chooseLockRow(page, 'Lock drawings');
  const head = lockHead(page);
  await expect(head).toHaveAttribute('title', 'Unlock drawings');
  await placeTrendLine(page);
  await expect(head).toHaveAttribute('title', 'Lock drawings');
  await expect(head).toHaveAttribute('aria-pressed', 'false');
});

test('with indicators locked, Alt+Arrow leaves the indicator row in place', async ({ page }) => {
  await openDeskWithTrendLine(page);
  await attachSma(page);
  await chooseLockRow(page, 'Lock indicators');
  await openObjectTree(page);
  const indicatorRow = page.locator('.object-tree-indicator-row').first();
  await expect(indicatorRow).toBeAttached();
  await focusRowName(indicatorRow);
  const indicatorIndex = await rowIndexOf(indicatorRow);
  await page.keyboard.press(`Alt+${stepKey(indicatorIndex)}`);
  await expect(indicatorRow).toHaveAttribute('data-row-index', String(indicatorIndex));
  await page.keyboard.press(stepKey(indicatorIndex));
  await expect(indicatorRow.getByRole('button').first()).not.toBeFocused();
  const drawingRow = page
    .locator('.object-tree-row:not(.object-tree-indicator-row)')
    .filter({ hasText: /trend/i })
    .first();
  await focusRowName(drawingRow);
  const drawingIndex = await rowIndexOf(drawingRow);
  await page.keyboard.press(`Alt+${stepKey(drawingIndex)}`);
  await expect(drawingRow).not.toHaveAttribute('data-row-index', String(drawingIndex));
});
