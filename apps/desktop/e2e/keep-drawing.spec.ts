import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  KEEP_DRAWING_SETTINGS_KEY,
  createKeepDrawingStore,
} from '../src/features/tools/keepDrawing/keepDrawingSettings';
import type { AnchorClick } from './helpers/drawingToolsPage';
import { openChart } from './helpers/openChart';
import {
  anchorPoint,
  openDeskOnChart,
  placeTrendLine,
  railEntry,
  railHead,
  savedLineCount,
  type RailSwitch,
} from './helpers/railModeSwitchPage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The stay-in-drawing switch: the store it reads and writes, its one button in the rail, and what the chart
 * does with a finished trend line while the switch is off and while it is on.
 */

/** The switch's rail entry, its one button and its name. */
const KEEP_DRAWING_SWITCH: RailSwitch = { groupId: 'keep-drawing', label: 'Stay in drawing mode' };

/** A value that names no switch, and one that is not even a stored record: both read as the default. */
const MALFORMED_SETTINGS: readonly string[] = ['{"enabled":"yes"}', '{'];

/** The second line's two anchors, away from the line the helper places. */
const SECOND_LINE_ANCHORS: readonly AnchorClick[] = [
  [2, 0.25],
  [6, 0.75],
];

/** A stand-in for the page's storage, holding what a case wrote and handing it back on the next read. */
function memoryStorage(entries: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> {
  const held = new Map(Object.entries(entries));
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => {
      held.set(key, value);
    },
  };
}

/** The switch's button in the rail. */
function keepDrawingHead(page: Page): Locator {
  return railHead(page, KEEP_DRAWING_SWITCH);
}

/** The pointer group's head, which carries `active` while the pointer is the active tool. */
function pointerHead(page: Page): Locator {
  return page.getByRole('button', { name: 'Pointer tools', exact: true });
}

/** Places one trend line with the tool that is still active: two presses, with no pick from the flyout. */
async function pressAnchors(page: Page, anchors: readonly AnchorClick[]): Promise<void> {
  for (const anchor of anchors) {
    const point = await anchorPoint(page, anchor);
    await page.mouse.click(point.x, point.y);
  }
}

test('the switch starts off and reads a malformed stored value as off', () => {
  expect(createKeepDrawingStore(memoryStorage()).getState().enabled).toBe(false);
  for (const stored of MALFORMED_SETTINGS) {
    const storage = memoryStorage({ [KEEP_DRAWING_SETTINGS_KEY]: stored });
    expect(createKeepDrawingStore(storage).getState().enabled).toBe(false);
  }
});

test('toggling the switch writes it, and the next run reads it back', () => {
  const storage = memoryStorage();
  const store = createKeepDrawingStore(storage);
  store.getState().toggle();
  expect(store.getState().enabled).toBe(true);
  expect(createKeepDrawingStore(storage).getState().enabled).toBe(true);
  store.getState().toggle();
  expect(store.getState().enabled).toBe(false);
  expect(createKeepDrawingStore(storage).getState().enabled).toBe(false);
});

test('the switch starts off with no menu, and a placed trend line returns to the pointer', async ({ page }) => {
  const { pageErrors } = await gotoWithStub(page);
  const head = keepDrawingHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect(head).not.toHaveClass(/active/);
  await expect(railEntry(page, KEEP_DRAWING_SWITCH).locator('.tool-rail-arrow')).toHaveCount(0);
  await openChart(page);
  await placeTrendLine(page);
  await expect(pointerHead(page)).toHaveClass(/active/);
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  expect(pageErrors).toEqual([]);
});

test('switched on, two trend lines are placed without picking the tool again, and Escape returns to the pointer', async ({
  page,
}) => {
  await openDeskOnChart(page);
  const head = keepDrawingHead(page);
  await head.click();
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await placeTrendLine(page);
  // The trend line tool is still the active one, so the next two presses place a line of their own.
  await expect(pointerHead(page)).not.toHaveClass(/active/);
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await pressAnchors(page, SECOND_LINE_ANCHORS);
  await expect.poll(() => savedLineCount(page)).toBe(2);
  await page.keyboard.press('Escape');
  await expect(pointerHead(page)).toHaveClass(/active/);
});

test('the switch survives a page reload', async ({ page }) => {
  await openDeskOnChart(page);
  const head = keepDrawingHead(page);
  await head.click();
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  const reloadedHead = keepDrawingHead(page);
  await expect(reloadedHead).toBeVisible();
  await expect(reloadedHead).toHaveAttribute('aria-pressed', 'true');
  await expect(reloadedHead).toHaveClass(/active/);
});
