import { expect, test, type Locator, type Page } from '@playwright/test';
import { canvasPaints, recordCanvasText, type CanvasPaint } from './helpers/canvasText';
import { panePoint, savedSettings } from './helpers/drawingToolsPage';
import { drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { placeRetracement } from './helpers/retracementPage';

/**
 * The Fib retracement's level text edited in place on the pane and then through the Drawing settings
 * dialog: the saved record holds the text typed on the pane and the text changed in the Style tab,
 * while an abandoned editor leaves the drawing without any text.
 */

/** The middle level whose text the pane edits in place, as a slot and a share of the pane height. */
const HALF_LEVEL_SLOT = 5;
const HALF_LEVEL_RATIO = 0.5;

/** The setting the retracement stores that level's text under. */
const HALF_LEVEL_SETTING_KEY = 'level4.text';

/** The in-place editor the pane opens on the level the pointer clicks. */
const PANE_EDITOR_NAME = 'Drawing text';

/** The toolbar button and the dialog controls that edit the same text. */
const SETTINGS_BUTTON_NAME = /settings/i;
const STYLE_TAB_NAME = 'Style';
const HALF_LEVEL_TEXT_LABEL = 'Level 0.5 text';
const CONFIRM_BUTTON_NAME = 'OK';

/** The level texts these cases write, and the text of a drawing whose editor was abandoned. */
const ENTRY_TEXT = 'Entry';
const EXIT_TEXT = 'Exit';
const NO_LEVEL_TEXT = '';

/** The hint a level offers while the pointer rests on it, as the pane paints it. */
const ADD_TEXT_HINT = '+ Add text';

/** What the 0 level's label starts with, a text every paint of the drawing writes before that hint. */
const ZERO_LEVEL_LABEL_PREFIX = '0 (';

/** How far from the page's left edge the pointer rests on the header above the chart host. */
const HEADER_INSET_PX = 8;

/**
 * Places a Fib retracement on the stub and writes a level text into the in-place editor of its 0.5 level,
 * which stays open for the caller to commit or abandon.
 */
async function placeRetracementAndWriteLevelText(page: Page, levelText: string): Promise<Locator> {
  await placeRetracement(page);

  const halfLevel = await panePoint(page, HALF_LEVEL_SLOT, HALF_LEVEL_RATIO);
  await page.mouse.move(halfLevel.x, halfLevel.y);
  await page.mouse.click(halfLevel.x, halfLevel.y);

  const editor = page.getByRole('textbox', { name: PANE_EDITOR_NAME });
  await expect(editor).toBeVisible();
  await page.keyboard.type(levelText);
  return editor;
}

/** Writes a level text on the pane and commits it with Enter, which closes the in-place editor. */
async function commitLevelTextOnPane(page: Page, levelText: string): Promise<void> {
  const editor = await placeRetracementAndWriteLevelText(page, levelText);
  await page.keyboard.press('Enter');
  await expect(editor).toBeHidden();
}

/** The level text the stored drawing holds, empty while it holds none. */
async function savedLevelText(page: Page): Promise<string> {
  const [retracement] = await savedDrawings(page);
  if (retracement === undefined) {
    return NO_LEVEL_TEXT;
  }
  return String(savedSettings(retracement)[HALF_LEVEL_SETTING_KEY] ?? NO_LEVEL_TEXT);
}

/** Waits until the desk holds the placed drawing and it stores this half level text. */
async function expectSavedLevelText(page: Page, levelText: string): Promise<void> {
  await expect.poll(async () => (await savedDrawings(page)).length).toBe(1);
  await expect.poll(() => savedLevelText(page)).toBe(levelText);
}

/** The index of the last painted text that matches, -1 while none of them does. */
function lastIndexOfPaint(paints: readonly CanvasPaint[], matches: (text: string) => boolean): number {
  for (let index = paints.length - 1; index >= 0; index -= 1) {
    if (matches(paints[index].text)) {
      return index;
    }
  }
  return -1;
}

/**
 * Whether the newest paint of the drawing holds the `+ Add text` hint: a paint writes the hint after the 0
 * level's label, so a hint standing before that label belongs to a paint that is gone.
 */
async function hintOnNewestPaint(page: Page): Promise<boolean> {
  const paints = await canvasPaints(page);
  const zeroLevelIndex = lastIndexOfPaint(paints, (text) => text.startsWith(ZERO_LEVEL_LABEL_PREFIX));
  const hintIndex = lastIndexOfPaint(paints, (text) => text === ADD_TEXT_HINT);
  return zeroLevelIndex >= 0 && hintIndex > zeroLevelIndex;
}

/** A page point on the header above the chart host, where the pointer has left every pane. */
async function headerPoint(page: Page): Promise<{ x: number; y: number }> {
  const chartHost = await page.locator('.chart-host').boundingBox();
  const chartTop = chartHost?.y ?? 0;
  return { x: HEADER_INSET_PX, y: Math.round(chartTop / 2) };
}

test('a level text typed on the pane is stored on the drawing', async ({ page }) => {
  await commitLevelTextOnPane(page, ENTRY_TEXT);

  await expectSavedLevelText(page, ENTRY_TEXT);
});

test('the Style tab shows the text written on the pane and stores the one it fills in', async ({ page }) => {
  await commitLevelTextOnPane(page, ENTRY_TEXT);

  await drawingToolbar(page).getByRole('button', { name: SETTINGS_BUTTON_NAME }).click();
  await page.getByRole('tab', { name: STYLE_TAB_NAME, exact: true }).click();
  const halfLevelTextField = page.getByLabel(HALF_LEVEL_TEXT_LABEL, { exact: true });
  await expect(halfLevelTextField).toHaveValue(ENTRY_TEXT);
  await halfLevelTextField.fill(EXIT_TEXT);
  await page.getByRole('button', { name: CONFIRM_BUTTON_NAME, exact: true }).click();

  await expectSavedLevelText(page, EXIT_TEXT);
});

test('Escape while typing keeps the drawing and stores no level text', async ({ page }) => {
  const editor = await placeRetracementAndWriteLevelText(page, ENTRY_TEXT);
  await page.keyboard.press('Escape');

  await expect(editor).toBeHidden();
  await expectSavedLevelText(page, NO_LEVEL_TEXT);
});

test('the + Add text hint follows the pointer on and off the chart', async ({ page }) => {
  // The recording observer must be in place before the app scripts paint the first frame.
  await recordCanvasText(page);
  await placeRetracement(page);

  const halfLevel = await panePoint(page, HALF_LEVEL_SLOT, HALF_LEVEL_RATIO);
  await page.mouse.move(halfLevel.x, halfLevel.y);
  await expect.poll(() => hintOnNewestPaint(page)).toBe(true);

  const header = await headerPoint(page);
  await page.mouse.move(header.x, header.y);
  await expect.poll(() => hintOnNewestPaint(page)).toBe(false);
});
