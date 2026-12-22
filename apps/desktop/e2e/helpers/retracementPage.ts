import { expect, type Page } from '@playwright/test';
import { clickAnchors, pressToolShortcut, type AnchorClick } from './drawingToolsPage';
import { drawingToolbar } from './drawingToolbarPage';
import { ready } from './fixedRangeProfilePage';
import { gotoWithStub } from './tauriStub';

/** The shortcut key that arms the Fib retracement on the stub's chart. */
const RETRACEMENT_SHORTCUT = 'F';

/** The two anchors the retracement is placed with, four bars apart: low left and high right. */
const RETRACEMENT_ANCHORS: readonly AnchorClick[] = [
  [3, 0.3],
  [7, 0.7],
];

/** Places a Fibonacci retracement on the stub's chart and waits for its toolbar. */
export async function placeRetracement(page: Page): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await pressToolShortcut(page, RETRACEMENT_SHORTCUT);
  await clickAnchors(page, RETRACEMENT_ANCHORS);
  await expect(drawingToolbar(page)).toBeVisible();
}
