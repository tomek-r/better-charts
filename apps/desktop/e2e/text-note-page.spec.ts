import { expect, test, type Locator, type Page } from '@playwright/test';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { canvasPaints, clearCanvasPaints, recordCanvasText } from './helpers/canvasText';
import { savedDrawings } from './helpers/drawingToolbarPage';
import { panePoint, pickTool, savedSettings } from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The note tools on the chart: a press opens the editor on the block or bubble it placed, the text typed
 * there is saved by a press elsewhere, Escape on an empty text leaves nothing behind while an empty comment
 * stays, clearing a saved text removes the drawing and undo brings it back, a click on the selected block
 * reopens its editor with the text it holds, and a saved pin shows its card again while the pointer rests
 * on it.
 */

/** The rail group the note tools sit in, and the menu that group opens. */
const NOTES_GROUP = 'text-notes';
const NOTES_MENU = 'Text and notes';

/** The rows of the Text, Pin, Comment, Note, Signpost and Callout tools in the menu their group opens. */
const TEXT_TOOL_LABEL = 'Text';
const PIN_TOOL_LABEL = 'Pin';
const COMMENT_TOOL_LABEL = 'Comment';
const NOTE_TOOL_LABEL = 'Note';
const SIGNPOST_TOOL_LABEL = 'Signpost';
const CALLOUT_TOOL_LABEL = 'Callout';

/** The tools a case places, types into and saves with one press elsewhere. */
const SAVED_TOOLS = [
  TEXT_TOOL_LABEL,
  NOTE_TOOL_LABEL,
  CALLOUT_TOOL_LABEL,
  PIN_TOOL_LABEL,
  COMMENT_TOOL_LABEL,
  SIGNPOST_TOOL_LABEL,
];

/** The tools whose empty note Escape drops, leaving no drawing behind and nothing to undo. */
const EMPTY_ESCAPE_TOOLS = [TEXT_TOOL_LABEL, NOTE_TOOL_LABEL, CALLOUT_TOOL_LABEL];

/** The bar slot and the share of the chart host a Text note is placed at, in the block's top left corner. */
const PLACEMENT_SLOT = 3;
const PLACEMENT_DOWN = 0.35;

/** The bar slot and the height the first press of Note and Callout lands on, left of the placement and lower. */
const FIRST_POINT_SLOT = PLACEMENT_SLOT - 2;
const FIRST_POINT_DOWN = 0.6;

/** The first press a note that takes a point before its placement makes, in pane slots and height share. */
const FIRST_POINT_PRESS = { slot: FIRST_POINT_SLOT, down: FIRST_POINT_DOWN };

/** The tools that take a pane point before the press that opens their editor, and where that point lands. */
const FIRST_PRESS_SPOTS: Partial<Record<string, { slot: number; down: number }>> = {
  [NOTE_TOOL_LABEL]: FIRST_POINT_PRESS,
  [CALLOUT_TOOL_LABEL]: FIRST_POINT_PRESS,
};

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

/** Presses the pane spot at one bar slot and height share of the chart host. */
async function pressSpot(page: Page, slot: number, down: number): Promise<void> {
  const point = await panePoint(page, slot, down);
  await page.mouse.click(point.x, point.y);
}

/** Picks a note tool, presses the point it takes first and then its placement, and waits for the editor. */
async function placeNote(page: Page, toolLabel: string): Promise<Locator> {
  await pickTool(page, toolLabel, NOTES_GROUP, NOTES_MENU);
  const firstPress = FIRST_PRESS_SPOTS[toolLabel];
  if (firstPress !== undefined) {
    await pressSpot(page, firstPress.slot, firstPress.down);
  }
  await pressSpot(page, PLACEMENT_SLOT, PLACEMENT_DOWN);
  const editor = textEditor(page);
  await expect(editor).toBeVisible();
  return editor;
}

/** Picks the Text tool, presses one pane spot and waits for the editor the press opens. */
async function placeTextNote(page: Page): Promise<Locator> {
  return placeNote(page, TEXT_TOOL_LABEL);
}

/** A pane point inside the block a press placed, past its corner and its padding. */
async function insideBlock(page: Page): Promise<{ x: number; y: number }> {
  const corner = await panePoint(page, PLACEMENT_SLOT, PLACEMENT_DOWN);
  return { x: corner.x + INSIDE_BLOCK_PX, y: corner.y + INSIDE_BLOCK_PX };
}

/** Presses a pane spot clear of the block, which settles the text the editor holds. */
async function pressElsewhere(page: Page): Promise<void> {
  await pressSpot(page, ELSEWHERE_SLOT, ELSEWHERE_DOWN);
}

/** Places a note tool, types its text and presses elsewhere, waiting until the backend holds that text. */
async function placeAndSaveNote(page: Page, toolLabel: string): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  const editor = await placeNote(page, toolLabel);
  await page.keyboard.type(TYPED_TEXT);
  await pressElsewhere(page);
  await expect(editor).toBeHidden();
  await expect.poll(() => savedText(page)).toBe(TYPED_TEXT);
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

/** Whether the chart's canvases have painted the text a saved pin's card holds since the last clear. */
async function pinCardShown(page: Page): Promise<boolean> {
  return (await canvasPaints(page)).some((paint) => paint.text === TYPED_TEXT);
}

for (const toolLabel of SAVED_TOOLS) {
  test(`placing a ${toolLabel} tool opens its editor, and a press elsewhere saves its text`, async ({ page }) => {
    await placeAndSaveNote(page, toolLabel);
  });
}

for (const toolLabel of EMPTY_ESCAPE_TOOLS) {
  test(`Escape on an empty ${toolLabel.toLowerCase()} leaves no drawing and nothing to undo`, async ({ page }) => {
    await gotoWithStub(page);
    await ready(page);
    const editor = await placeNote(page, toolLabel);

    await page.keyboard.press('Escape');

    await expect(editor).toBeHidden();
    await expect.poll(() => savedCount(page)).toBe(0);
    await expect(undoButton(page)).toBeDisabled();
  });
}

test('Escape on a fresh Comment keeps the comment', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  const editor = await placeNote(page, COMMENT_TOOL_LABEL);

  await page.keyboard.press('Escape');

  await expect(editor).toBeHidden();
  await expect.poll(() => savedCount(page)).toBe(1);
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

test('a saved Pin shows its card again while the pointer rests on it', async ({ page }) => {
  await recordCanvasText(page);
  await placeAndSaveNote(page, PIN_TOOL_LABEL);

  // The press that saved the text left the pointer clear of the pin, where its card stays hidden.
  await clearCanvasPaints(page);
  await waitTwoAnimationFrames(page);
  expect(await pinCardShown(page)).toBe(false);

  const tip = await panePoint(page, PLACEMENT_SLOT, PLACEMENT_DOWN);
  await page.mouse.move(tip.x, tip.y);
  await expect.poll(() => pinCardShown(page)).toBe(true);
});
