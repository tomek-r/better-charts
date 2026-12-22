import { expect, test, type Page } from '@playwright/test';
import { clickAnchors, FIB_GANN_GROUP, FIB_GANN_MENU, pickTool, type AnchorClick } from './helpers/drawingToolsPage';
import { savedDrawings } from './helpers/drawingToolbarPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The Gann box placed through the real browser: Shift grows the two anchors' bar distance to the Gann bar
 * series while the box is placed, and the saved record keeps exactly that distance.
 */

/** The Gann box row of its rail group's flyout. */
const GANN_BOX_LABEL = 'Gann box';

/** The two spots a Gann box is placed with, two bars apart: bar slots 3 and 5 of the stub's chart. */
const BOX_ANCHORS: readonly AnchorClick[] = [
  [3, 0.3],
  [5, 0.7],
];

/** One bar of the stub's chart, which draws a five-minute bar. */
const BAR_MS = 300_000;

/** The bar distance Shift grows those two spots to: the Gann bar series' five bars. */
const SHIFTED_GAP_MS = 5 * BAR_MS;

/** The bar distance the same two spots keep without Shift: the two bars between them. */
const PRESSED_GAP_MS = 2 * BAR_MS;

test('a Gann box placed with Shift held saves its two anchors five bars apart', async ({ page }) => {
  await openGannBox(page);
  await page.keyboard.down('Shift');
  await clickAnchors(page, BOX_ANCHORS);
  await page.keyboard.up('Shift');
  await expect.poll(() => savedAnchorGapMs(page)).toBe(SHIFTED_GAP_MS);
});

test('a Gann box placed without Shift saves its two anchors two bars apart', async ({ page }) => {
  await openGannBox(page);
  await clickAnchors(page, BOX_ANCHORS);
  await expect.poll(() => savedAnchorGapMs(page)).toBe(PRESSED_GAP_MS);
});

/** Opens the stub chart and picks the Gann box from its own rail group's flyout. */
async function openGannBox(page: Page): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await pickTool(page, GANN_BOX_LABEL, FIB_GANN_GROUP, FIB_GANN_MENU);
}

/** How far apart the stub has saved the two anchors of its Gann box, or NaN while it holds fewer than two. */
async function savedAnchorGapMs(page: Page): Promise<number> {
  const [record] = await savedDrawings(page);
  const points = record?.points;
  if (!Array.isArray(points) || points.length < 2) {
    return Number.NaN;
  }
  const [first, second] = points as Array<{ timeMs: number }>;
  return Math.abs(second.timeMs - first.timeMs);
}
