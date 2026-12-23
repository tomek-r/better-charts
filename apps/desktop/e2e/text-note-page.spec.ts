import { expect, test, type Locator, type Page } from '@playwright/test';
import { savedDrawings } from './helpers/drawingToolbarPage';
import { panePoint, pickTool, savedSettings } from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The Text tool on the chart: a press opens its editor on the block it placed, the text typed there is saved
 * by a press elsewhere, Escape on an empty text leaves nothing behind, clearing a saved text removes the
 * drawing and undo brings it back, and a click on the selected block reopens its editor with the text it
 * holds.
 */

/** The rail group the Text tool sits in, and the menu that group opens. */
const NOTES_GROUP = 'text-notes';
const NOTES_MENU = 'Text and notes';

/** The Text tool's row in the menu its group opens. */
const TEXT_TOOL_LABEL = 'Text';

/** The bar slot and the share of the chart host a Text note is placed at, in the block's top left corner. */
const PLACEMENT_SLOT = 3;
const PLACEMENT_DOWN = 0.35;

/** How far inside the block's corner a press lands, clear of the corner and its padding, in pane CSS px. */
const INSIDE_BLOCK_PX = 6;

/** A bar slot and the height a press elsewhere lands on, clear of the block a case placed. */
const ELSEWHERE_SLOT = 8;
const ELSEWHERE_DOWN = 0.8;

/** The text the cases type into the editor. */
const TYPED_TEXT = 'Note';

/** The editor the pane opens over the block, named as the app names it. */
const EDITOR_NAME = 'Drawing text';

/** The setting a text note stores its text under, and the Undo button of the chart header. */
const TEXT_SETTING_KEY = 'text';
const UNDO_BUTTON_NAME = 'Undo';

/** The inline editor one drawing's text is typed in. */
function textEditor(page: Page): Locator {
  return page.getByRole('textbox', { name: EDITOR_NAME });
}

/** The Undo button of the chart header. */
function undoButton(page: Page): Locator {
  return page.locator('.chart-header-tools').getByRole('button', { name: UNDO_BUTTON_NAME, exact: true });
}

/** The text the saved drawing holds, undefined while the backend holds no drawing at all. */
async function savedText(page: Page): Promise<unknown> {
  const [record] = await savedDrawings(page);
  return record === undefined ? undefined : savedSettings(record)[TEXT_SETTING_KEY];
}

/** How many drawings the backend holds. */
async function savedCount(page: Page): Promise<number> {
  return (await savedDrawings(page)).length;
}

/** Picks the Text tool, presses one pane spot and waits for the editor the press opens. */
async function placeTextNote(page: Page): Promise<Locator> {
  await pickTool(page, TEXT_TOOL_LABEL, NOTES_GROUP, NOTES_MENU);
  const corner = await panePoint(page, PLACEMENT_SLOT, PLACEMENT_DOWN);
  await page.mouse.click(corner.x, corner.y);
  const editor = textEditor(page);
  await expect(editor).toBeVisible();
  return editor;
}

/** A pane point inside the block a press placed, past its corner and its padding. */
async function insideBlock(page: Page): Promise<{ x: number; y: number }> {
  const corner = await panePoint(page, PLACEMENT_SLOT, PLACEMENT_DOWN);
  return { x: corner.x + INSIDE_BLOCK_PX, y: corner.y + INSIDE_BLOCK_PX };
}

/** Presses a pane spot clear of the block, which settles the text the editor holds. */
async function pressElsewhere(page: Page): Promise<void> {
  const spot = await panePoint(page, ELSEWHERE_SLOT, ELSEWHERE_DOWN);
  await page.mouse.click(spot.x, spot.y);
}

/** Places a Text note, types its text and saves it with the chord the block keeps selected. */
async function savedTextNote(page: Page): Promise<void> {
  await placeTextNote(page);
  await page.keyboard.type(TYPED_TEXT);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => savedText(page)).toBe(TYPED_TEXT);
}

/** Opens the chart, places a saved Text note and presses inside its block, answering the editor it opens. */
async function openSavedTextNoteEditor(page: Page): Promise<Locator> {
  await gotoWithStub(page);
  await ready(page);
  await savedTextNote(page);
  const press = await insideBlock(page);
  await page.mouse.click(press.x, press.y);
  return textEditor(page);
}

test('placing a Text note opens its editor, and a press elsewhere saves the text typed in it', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  const editor = await placeTextNote(page);

  await page.keyboard.type(TYPED_TEXT);
  await pressElsewhere(page);

  await expect(editor).toBeHidden();
  await expect.poll(() => savedText(page)).toBe(TYPED_TEXT);
});

test('Escape on an empty text leaves no drawing and nothing to undo', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  const editor = await placeTextNote(page);

  await page.keyboard.press('Escape');

  await expect(editor).toBeHidden();
  await expect.poll(() => savedCount(page)).toBe(0);
  await expect(undoButton(page)).toBeDisabled();
});

test('a click on the selected text opens its editor with the text it holds', async ({ page }) => {
  const editor = await openSavedTextNoteEditor(page);

  await expect(editor).toHaveText(TYPED_TEXT);
});

test('clearing a saved text and pressing elsewhere removes the drawing, and undo brings it back', async ({ page }) => {
  const editor = await openSavedTextNoteEditor(page);
  await expect(editor).toBeVisible();
  await editor.fill('');
  await pressElsewhere(page);

  await expect(editor).toBeHidden();
  await expect.poll(() => savedCount(page)).toBe(0);
  await undoButton(page).click();
  await expect.poll(() => savedText(page)).toBe(TYPED_TEXT);
});
