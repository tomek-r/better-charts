import { expect, test, type Locator, type Page } from '@playwright/test';
import { REMOVE_INDICATOR_LABEL } from '../src/features/chart/engine/legend/indicatorLegendLabels';
import { dragPaneSeparatorUp } from './helpers/chartHost';
import { selectedDrawing } from './helpers/drawingToolbarPage';
import { drawnIndicators } from './helpers/indicatorFrames';
import { PRICE_PANE_GROUP, openObjectTree, paneGroup } from './helpers/indicatorObjectTree';
import { failOnPageNoise } from './helpers/pageNoise';
import {
  HIDE_DRAWING_BUTTON_NAME,
  LOCK_DRAWING_BUTTON_NAME,
  PRICE_DRAWING_ID,
  PRICE_PANE_LINE,
  REMOVE_DRAWING_BUTTON_NAME,
  RSI_DRAWING_ID,
  RSI_PANE_GROUP,
  RSI_PANE_LINE,
  SAVED_RSI,
  bootWithDrawings,
  clickRowButton,
  drawingRow,
  indicatorRow,
  savedDrawingIds,
} from './helpers/paneDrawings';
import { openWithSavedIndicators } from './helpers/savedIndicators';

failOnPageNoise();

const UNDO_BUTTON_NAME = 'Undo';
const REDO_BUTTON_NAME = 'Redo';
/** The order the seeded drawings are saved in, and the state every undo of the price line restores. */
const SAVED_ORDER = [RSI_DRAWING_ID, PRICE_DRAWING_ID];
/** What the symbol search field is typed, so that Control+z has text of its own to undo. */
const TYPED_SYMBOL = 'EURUSD';
const SAVED_MACD = { instanceId: 'macd-1', definitionId: 'macd', settings: {} };
/** The height of a pane never resized, relative to the price pane, and how far up its separator is dragged. */
const DEFAULT_PANE_HEIGHT = 0.125;
const DRAG_UP_PX = 60;
/** The keys of each platform: the one that undoes, every one that redoes, the ones it ignores, and the titles. */
const PLATFORM_KEYS = [
  {
    platform: 'macos',
    undo: 'Meta+z',
    redo: ['Meta+Shift+z'],
    ignored: ['Control+z', 'Alt+Meta+z'],
    titles: ['Undo (⌘Z)', 'Redo (⇧⌘Z)'],
  },
  {
    platform: 'windows',
    undo: 'Control+z',
    redo: ['Control+y', 'Control+Shift+z'],
    ignored: ['Meta+z', 'Control+Alt+z'],
    titles: ['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)'],
  },
] as const;

function undoButton(page: Page): Locator {
  return page.locator('.chart-header-tools').getByRole('button', { name: UNDO_BUTTON_NAME, exact: true });
}

function redoButton(page: Page): Locator {
  return page.locator('.chart-header-tools').getByRole('button', { name: REDO_BUTTON_NAME, exact: true });
}

function priceDrawingRow(page: Page): Locator {
  return drawingRow(page, PRICE_PANE_GROUP, PRICE_DRAWING_ID);
}

/** Removes the price-pane line through the buttons its row paints on hover, and waits for the save. */
async function removePriceLine(page: Page): Promise<void> {
  await clickRowButton(priceDrawingRow(page), REMOVE_DRAWING_BUTTON_NAME);
  await expect.poll(() => savedDrawingIds(page)).toEqual([RSI_DRAWING_ID]);
}

/** Checks the price line is on the chart and back in the backend's records. */
async function expectPriceLineRestored(page: Page): Promise<void> {
  await expect(priceDrawingRow(page)).toBeVisible();
  await expect.poll(() => savedDrawingIds(page)).toEqual(SAVED_ORDER);
}

/** Checks the price line is off the chart and gone from the backend's records. */
async function expectPriceLineRemoved(page: Page): Promise<void> {
  await expect(priceDrawingRow(page)).toHaveCount(0);
  await expect.poll(() => savedDrawingIds(page)).toEqual([RSI_DRAWING_ID]);
}

/** The pane height of the RSI relative to the price pane, NaN while it draws none. */
async function rsiPaneHeight(page: Page): Promise<number> {
  const drawn = await drawnIndicators(page);
  return drawn.find(({ id }) => id === SAVED_RSI.instanceId)?.paneHeight ?? Number.NaN;
}

/** The pane each drawn indicator sits in, by instance id. */
async function paneIndexes(page: Page): Promise<Record<string, number>> {
  const drawn = await drawnIndicators(page);
  return Object.fromEntries(drawn.map(({ id, paneIndex }) => [id, paneIndex]));
}

test('a removed drawing comes back with undo and goes again with redo', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await removePriceLine(page);
  await expect(undoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expectPriceLineRestored(page);
  await expect(redoButton(page)).toBeEnabled();
  await redoButton(page).click();
  await expectPriceLineRemoved(page);
});

test('the keyboard undoes and redoes', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await removePriceLine(page);
  await page.keyboard.press('Control+z');
  await expectPriceLineRestored(page);
  await page.keyboard.press('Control+y');
  await expectPriceLineRemoved(page);
  await page.keyboard.press('Control+z');
  await expectPriceLineRestored(page);
  await page.keyboard.press('Control+Shift+z');
  await expectPriceLineRemoved(page);
});

test('removing an indicator and the drawings of its pane is one step', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await clickRowButton(indicatorRow(page, RSI_PANE_GROUP, SAVED_RSI.instanceId), REMOVE_INDICATOR_LABEL);
  await expect(paneGroup(page, RSI_PANE_GROUP)).toHaveCount(0);
  await expect.poll(() => savedDrawingIds(page)).toEqual([PRICE_DRAWING_ID]);
  await expect(undoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expect(paneGroup(page, RSI_PANE_GROUP)).toBeVisible();
  await expect(indicatorRow(page, RSI_PANE_GROUP, SAVED_RSI.instanceId)).toBeVisible();
  await expect(drawingRow(page, RSI_PANE_GROUP, RSI_DRAWING_ID)).toBeVisible();
  await expect.poll(() => savedDrawingIds(page)).toEqual(SAVED_ORDER);
  await expect(undoButton(page)).toBeDisabled();
});

test('a new action drops the steps that could be redone', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await clickRowButton(priceDrawingRow(page), HIDE_DRAWING_BUTTON_NAME);
  await expect(undoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expect(redoButton(page)).toBeEnabled();
  await clickRowButton(priceDrawingRow(page), LOCK_DRAWING_BUTTON_NAME);
  await expect(redoButton(page)).toBeDisabled();
});

test('nothing can be undone on a chart that was just loaded', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await expect(undoButton(page)).toBeDisabled();
  await expect(redoButton(page)).toBeDisabled();
});

test('a symbol or a text field keeps its own undo', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await removePriceLine(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.type(TYPED_SYMBOL);
  await page.keyboard.press('Control+z');
  await expectPriceLineRemoved(page);
  await page.keyboard.press('Escape');
  await expectPriceLineRemoved(page);
  await expect(undoButton(page)).toBeEnabled();
});

test('undoing a pane resize gives the pane its height back, and redo resizes it again', async ({ page }) => {
  await openWithSavedIndicators(page, [SAVED_RSI]);
  await expect.poll(() => rsiPaneHeight(page)).toBeCloseTo(DEFAULT_PANE_HEIGHT, 2);
  await dragPaneSeparatorUp(page, DRAG_UP_PX);
  await expect(undoButton(page)).toBeEnabled();
  const draggedHeight = await rsiPaneHeight(page);
  expect(draggedHeight).toBeGreaterThan(DEFAULT_PANE_HEIGHT);

  await undoButton(page).click();
  await expect.poll(() => rsiPaneHeight(page)).toBeCloseTo(DEFAULT_PANE_HEIGHT, 2);
  await redoButton(page).click();
  await expect.poll(() => rsiPaneHeight(page)).toBeCloseTo(draggedHeight, 2);
});

test('a removed indicator comes back to its old place among the panes', async ({ page }) => {
  await openWithSavedIndicators(page, [SAVED_RSI, SAVED_MACD]);
  await openObjectTree(page);
  await expect.poll(() => paneIndexes(page)).toEqual({ [SAVED_RSI.instanceId]: 1, [SAVED_MACD.instanceId]: 2 });
  await clickRowButton(indicatorRow(page, RSI_PANE_GROUP, SAVED_RSI.instanceId), REMOVE_INDICATOR_LABEL);
  await expect.poll(() => paneIndexes(page)).toEqual({ [SAVED_MACD.instanceId]: 1 });

  await undoButton(page).click();
  await expect.poll(() => paneIndexes(page)).toEqual({ [SAVED_RSI.instanceId]: 1, [SAVED_MACD.instanceId]: 2 });
});

test('a changed chart setting is undone too', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await page.keyboard.press('Alt+i');
  await expect(undoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expect(undoButton(page)).toBeDisabled();
  await expect(redoButton(page)).toBeEnabled();
});

test('undo keeps the drawing the user has selected', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  await clickRowButton(priceDrawingRow(page), LOCK_DRAWING_BUTTON_NAME);
  await drawingRow(page, RSI_PANE_GROUP, RSI_DRAWING_ID).click();
  await expect.poll(async () => (await selectedDrawing(page))?.drawingId).toBe(RSI_DRAWING_ID);
  await undoButton(page).click();
  await expect(redoButton(page)).toBeEnabled();
  expect((await selectedDrawing(page))?.drawingId).toBe(RSI_DRAWING_ID);
});

for (const { platform, undo, redo, ignored, titles } of PLATFORM_KEYS) {
  test(`undo and redo answer the keys of ${platform} only`, async ({ page }) => {
    await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE], platform);
    await expect(undoButton(page)).toHaveAttribute('title', titles[0]);
    await expect(redoButton(page)).toHaveAttribute('title', titles[1]);
    await removePriceLine(page);
    await expect(undoButton(page)).toBeEnabled();
    for (const key of ignored) {
      await page.keyboard.press(key);
    }
    await expect(redoButton(page)).toBeDisabled();
    for (const key of redo) {
      await page.keyboard.press(undo);
      await expectPriceLineRestored(page);
      await page.keyboard.press(key);
      await expectPriceLineRemoved(page);
    }
  });
}
